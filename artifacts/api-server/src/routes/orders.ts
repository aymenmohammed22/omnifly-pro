import { Router } from "express";
import { db, createDoubleEntryJournal } from "../lib/sqlite";
import { getAuthUser } from "./auth";
import { getCustomerAccountCode } from "./customers";
import { getBusinessDate, getSqlBusinessDateModifier } from "../lib/business-day";
import { requireGranularPermission } from "../lib/branch-access";

const router = Router();

function formatOrder(o: any, items: any[]) {
  return {
    id: o.id,
    invoiceNumber: o.invoice_number,
    subtotal: o.subtotal,
    discount: o.discount,
    tax: o.tax,
    total: o.total,
    paymentMethod: o.payment_method,
    cashAmount: o.cash_amount,
    cardAmount: o.card_amount,
    customerId: o.customer_id,
    customerName: o.customer_name,
    userId: o.user_id,
    userName: o.user_name,
    note: o.note,
    orderType: o.order_type ?? "dine-in",
    tableNumber: o.table_number ?? null,
    createdAt: (function(d: string){
      if(!d) return d;
      let s = String(d).trim();
      if(s.includes(" ")) s = s.replace(" ", "T");
      if(!s.endsWith("Z") && !s.match(/[+-]\d{2}:\d{2}$/)) s += "Z";
      return s;
    })(o.created_at),
    items: items.map(i => ({
      productId: i.product_id,
      productName: i.product_name,
      quantity: i.quantity,
      unitPrice: i.unit_price,
      total: i.total,
      categoryId: i.category_id ?? null,
      categoryName: i.category_name ?? null,
    })),
  };
}

router.get("/orders", (req, res) => {
  const { startDate, endDate, userId, orderType } = req.query;
  let sql = `
    SELECT o.*, u.name as user_name, c.name as customer_name
    FROM orders o
    LEFT JOIN users u ON u.id = o.user_id
    LEFT JOIN customers c ON c.id = o.customer_id
    WHERE 1=1
  `;
  const params: any[] = [];
  const salesModifier = getSqlBusinessDateModifier("sales");
  if (startDate) { sql += ` AND date(datetime(o.created_at, '${salesModifier}')) >= ?`; params.push(startDate); }
  if (endDate) { sql += ` AND date(datetime(o.created_at, '${salesModifier}')) <= ?`; params.push(endDate); }
  if (userId) { sql += " AND o.user_id=?"; params.push(userId); }
  if (orderType) { sql += " AND o.order_type=?"; params.push(orderType); }
  sql += " ORDER BY o.created_at DESC LIMIT 200";
  const orders = db.prepare(sql).all(...params) as any[];
  const itemsByOrder = new Map<number, any[]>();
  if (orders.length > 0) {
    const orderIds = orders.map(o => o.id);
    const placeholders = orderIds.map(() => "?").join(",");
    const allItems = db.prepare(`SELECT * FROM order_items WHERE order_id IN (${placeholders})`).all(...orderIds) as any[];
    for (const item of allItems) {
      const list = itemsByOrder.get(item.order_id);
      if (list) list.push(item);
      else itemsByOrder.set(item.order_id, [item]);
    }
  }
  const result = orders.map(o => formatOrder(o, itemsByOrder.get(o.id) || []));
  res.json(result);
});

router.post("/orders", (req, res) => {
  try {
    const authUser = getAuthUser(req);
    if (!authUser) { res.status(401).json({ error: "غير مصرح - يرجى تسجيل الدخول" }); return; }
    if (!requireGranularPermission(authUser, res, "perm_sales_invoices", "ليس لديك صلاحية الوصول وإصدار فواتير المبيعات")) return;
    if (!requireGranularPermission(authUser, res, "perm_create_invoice", "ليس لديك صلاحية إنشاء فواتير جديدة")) return;
    const { items, paymentMethod, subtotal, discount, tax, total, cashAmount, cardAmount, customerId, userId, note, orderType, tableNumber, safeId, safe_id } = req.body;
    if (!items?.length) { res.status(400).json({ error: "لا توجد منتجات في الفاتورة" }); return; }

    const effectiveUserId = userId ?? authUser.id;
    // Look for either safeId or safe_id, default to 1 or existing safe
    const parsedSafeId = Number(safeId ?? safe_id);
    let effectiveSafeId = (!isNaN(parsedSafeId) && parsedSafeId > 0) ? parsedSafeId : 1;
    try {
      const safeCheck = db.prepare("SELECT id FROM safes WHERE id=?").get(effectiveSafeId);
      if (!safeCheck) {
        const firstSafe = db.prepare("SELECT id FROM safes LIMIT 1").get() as any;
        if (firstSafe) {
          effectiveSafeId = firstSafe.id;
        } else {
          const ins = db.prepare("INSERT INTO safes (name, balance, currency, notes, active) VALUES (?, ?, ?, ?, 1)").run("الصندوق الرئيسي", 0, "ريال", "صندوق افتراضي");
          effectiveSafeId = ins.lastInsertRowid;
        }
      }
    } catch (e) {
      try {
        const ins = db.prepare("INSERT INTO safes (name, balance, currency, notes, active) VALUES (?, ?, ?, ?, 1)").run("الصندوق الرئيسي", 0, "ريال", "صندوق افتراضي");
        effectiveSafeId = ins.lastInsertRowid;
      } catch (err2) {
        effectiveSafeId = 1;
      }
    }

    // O(1) / recent-rows sequential invoice number generation instead of scanning entire orders history
    const maxRow = db.prepare(`
      SELECT COALESCE(MAX(CASE WHEN invoice_number GLOB '[0-9]*' THEN CAST(invoice_number AS INTEGER) ELSE 0 END), 0) as max_num
      FROM orders
    `).get() as { max_num: number } | undefined;
    const recentOrders = db.prepare("SELECT invoice_number FROM orders ORDER BY id DESC LIMIT 20").all() as { invoice_number: string }[];
    let maxNum = Number(maxRow?.max_num || 0);
    for (const o of recentOrders) {
      const matches = String(o.invoice_number).match(/\d+/g);
      if (matches && matches.length > 0) {
        const val = parseInt(matches[matches.length - 1], 10);
        if (!isNaN(val) && val > maxNum) {
          maxNum = val;
        }
      }
    }
    const nextNum = maxNum + 1;
    const invoiceNumber = String(nextNum);
    const createdAt = new Date().toISOString();

    const orderId = db.transaction(() => {
      let insertedOrderId: number;
      try {
        const r = db.prepare(`
          INSERT INTO orders (
            invoice_number, subtotal, discount, tax, total, 
            payment_method, cash_amount, card_amount, 
            customer_id, user_id, note, order_type, 
            table_number, safe_id, created_at, status
          )
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'completed')
        `).run(
          invoiceNumber,
          subtotal ?? 0,
          discount ?? 0,
          tax ?? 0,
          total ?? 0,
          paymentMethod ?? "cash",
          cashAmount ?? (paymentMethod === "cash" ? total : null),
          cardAmount ?? (paymentMethod === "card" ? total : null),
          customerId ? Number(customerId) : null,
          effectiveUserId,
          note ?? null,
          orderType ?? "dine-in",
          tableNumber ?? null,
          effectiveSafeId,
          createdAt
        );
        insertedOrderId = Number(r.lastInsertRowid);
      } catch (insertErr: any) {
        console.warn("Order insert with safe_id failed, retrying without safe_id:", insertErr.message);
        const r2 = db.prepare(`
          INSERT INTO orders (
            invoice_number, subtotal, discount, tax, total, 
            payment_method, cash_amount, card_amount, 
            customer_id, user_id, note, order_type, 
            table_number, created_at, status
          )
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'completed')
        `).run(
          invoiceNumber,
          subtotal ?? 0,
          discount ?? 0,
          tax ?? 0,
          total ?? 0,
          paymentMethod ?? "cash",
          cashAmount ?? (paymentMethod === "cash" ? total : null),
          cardAmount ?? (paymentMethod === "card" ? total : null),
          customerId ? Number(customerId) : null,
          effectiveUserId,
          note ?? null,
          orderType ?? "dine-in",
          tableNumber ?? null,
          createdAt
        );
        insertedOrderId = Number(r2.lastInsertRowid);
      }

      // Update Safe Balance if cash or card
      try {
        if (paymentMethod === "cash" || paymentMethod === "card") {
          db.prepare("UPDATE safes SET balance = balance + ? WHERE id=?").run(total, effectiveSafeId);
        }
      } catch (safeErr: any) {
        console.warn("Safe balance update notice:", safeErr.message);
      }

      const insertItem = db.prepare(`
        INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price, total, category_id, category_name)
        VALUES (?,?,?,?,?,?,?,?)
      `);
      const selectProd = db.prepare("SELECT p.*, c.name as cat_name FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.id=?");
      const selectRecipes = db.prepare("SELECT * FROM product_recipes WHERE product_id=?");
      const selectIng = db.prepare("SELECT * FROM products WHERE name=? COLLATE NOCASE LIMIT 1");
      const updateStock = db.prepare("UPDATE products SET stock=? WHERE id=?");
      const insertStockMov = db.prepare(`
        INSERT INTO stock_movements (product_id, type, quantity, previous_stock, new_stock, reason, reference_id, user_name)
        VALUES (?, 'out', ?, ?, ?, ?, ?, ?)
      `);

      let orderCogs = 0;

      for (const item of items) {
        const prod = selectProd.get(item.productId) as any;
        const name = prod?.name ?? "منتج محذوف";
        insertItem.run(insertedOrderId, item.productId, name, item.quantity, item.unitPrice, item.quantity * item.unitPrice, prod?.category_id ?? null, prod?.cat_name ?? null);

        if (prod) {
          try {
            // BOM recipe subtraction
            const recipes = selectRecipes.all(prod.id) as any[];
            if (recipes.length > 0) {
              let recipeCostSum = 0;
              for (const rec of recipes) {
                const ingProduct = selectIng.get(rec.ingredient_name) as any;
                const totalQtyDeducted = (rec.quantity || 1) * item.quantity;
                if (ingProduct) {
                  const prevStock = ingProduct.stock ?? 0;
                  const newStock = Math.max(0, prevStock - totalQtyDeducted);
                  updateStock.run(newStock, ingProduct.id);

                  try {
                    insertStockMov.run(ingProduct.id, totalQtyDeducted, prevStock, newStock, `استهلاك وصفة مبيعات لـ ${prod.name}`, insertedOrderId, authUser.name);
                  } catch {}

                  recipeCostSum += (ingProduct.cost || 0) * (rec.quantity || 1);
                }
              }
              orderCogs += recipeCostSum * item.quantity;
            } else {
              const prevStock = prod.stock ?? 0;
              const newStock = Math.max(0, prevStock - item.quantity);
              updateStock.run(newStock, prod.id);

              try {
                insertStockMov.run(prod.id, item.quantity, prevStock, newStock, "مبيعات مباشرة", insertedOrderId, authUser.name);
              } catch {}

              orderCogs += (prod.cost || 0) * item.quantity;
            }
          } catch (stockErr: any) {
            console.warn("Stock movement deduction notice:", stockErr.message);
          }
        }
      }

      // Create Balanced Double-Entry Journal for Order Sale
      try {
        const isCredit = paymentMethod === "credit";
        const debitAccount = isCredit ? getCustomerAccountCode(customerId) : "11100"; // AR or Safe cash
        const revenueAccount = "41000"; // Sales revenue

        const lines = [
          { account_code: debitAccount, debit: total, credit: 0, description: `مبيعات الفاتورة رقم ${invoiceNumber}` },
          { account_code: revenueAccount, debit: 0, credit: total, description: `إيراد مبيعات الفاتورة رقم ${invoiceNumber}` }
        ];

        if (orderCogs > 0) {
          lines.push({ account_code: "51000", debit: orderCogs, credit: 0, description: `تكلفة البضاعة المباعة للفاتورة رقم ${invoiceNumber}` });
          lines.push({ account_code: "11300", debit: 0, credit: orderCogs, description: `تخفيض المخزون للمبيعات رقم ${invoiceNumber}` });
        }

        createDoubleEntryJournal(
          getBusinessDate("sales"),
          `فاتورة مبيعات رقم ${invoiceNumber}`,
          "sale",
          insertedOrderId,
          lines
        );

        if (isCredit && customerId) {
          db.prepare("UPDATE customers SET balance = balance + ? WHERE id=?").run(total, customerId);
        }
      } catch (journalErr: any) {
        console.error("Failed to generate double entry for sale:", journalErr.message);
      }

      return insertedOrderId;
    })();

    const order = db.prepare(`
      SELECT o.*, u.name as user_name, c.name as customer_name
      FROM orders o LEFT JOIN users u ON u.id=o.user_id LEFT JOIN customers c ON c.id=o.customer_id
      WHERE o.id=?
    `).get(orderId) as any;
    const orderItems = db.prepare("SELECT * FROM order_items WHERE order_id=?").all(orderId) as any[];
    res.status(201).json(formatOrder(order, orderItems));
  } catch (err: any) {
    console.error("Order creation fatal error:", err);
    res.status(500).json({ error: err?.message || "حدث خطأ أثناء حفظ الفاتورة" });
  }
});

/* ── البحث عن طلب بواسطة رقم الفاتورة أو ID للـ المرتجعات ── */
router.get("/orders/lookup", (req, res) => {
  const authUser = getAuthUser(req);
  if (!authUser) { res.status(401).json({ error: "غير مصرح" }); return; }

  const qRaw = req.query.q || req.query.invoice || req.query.invoiceNumber || req.query.id;
  if (!qRaw || !String(qRaw).trim()) {
    res.status(400).json({ error: "مطلوب رقم الفاتورة للبحث" });
    return;
  }

  // Convert Arabic digits to English digits
  const toEnglishDigits = (str: string) => str.replace(/[٠-٩]/g, d => '0123456789'[d.charCodeAt(0) - 0x0660]);
  
  const qStr = toEnglishDigits(String(qRaw).trim());
  // Remove any common prefixes and leading zeros for a cleaner search
  const cleanQ = qStr.replace(/^(inv|ord|#|ref|فاتورة|رقم)-?/i, "").replace(/^0+/, "") || qStr;
  
  // Also try to find by just numbers if there are any
  const numbersOnly = qStr.replace(/\D/g, "");

  try {
    // Advanced lookup: Try exact match on invoice_number, exact match on ID, 
    // and also check if the invoice_number contains the clean search term
    let orderRows = db.prepare(`
      SELECT o.*, u.name as user_name, u.role as user_role, c.name as customer_name
      FROM orders o
      LEFT JOIN users u ON u.id=o.user_id
      LEFT JOIN customers c ON c.id=o.customer_id
      WHERE o.invoice_number = ?
         OR o.invoice_number = ?
         OR TRIM(o.invoice_number) = ?
         OR CAST(o.id AS TEXT) = ?
         OR CAST(o.id AS TEXT) = ?
         OR o.invoice_number LIKE ?
         OR o.invoice_number LIKE ?
         OR (LENGTH(?) > 0 AND (o.invoice_number LIKE ? OR CAST(o.id AS TEXT) = ?))
      ORDER BY 
        CASE 
          WHEN o.invoice_number = ? THEN 0 
          WHEN CAST(o.id AS TEXT) = ? THEN 1
          WHEN TRIM(o.invoice_number) = ? THEN 2
          WHEN o.invoice_number = ? THEN 3
          WHEN o.invoice_number LIKE ? THEN 4
          ELSE 5 
        END,
        o.created_at DESC
      LIMIT 20
    `).all(
      qStr, cleanQ, cleanQ, qStr, cleanQ, `%${cleanQ}`, `%${qStr}%`,
      numbersOnly, `%${numbersOnly}%`, numbersOnly,
      qStr, qStr, cleanQ, cleanQ, `%${cleanQ}`
    ) as any[];

    if (!orderRows || orderRows.length === 0) {
      res.status(404).json({ error: `لم يتم العثور على الفاتورة رقم "${qStr}"` });
      return;
    }

    const results = orderRows.map(orderRow => {
      const items = db.prepare("SELECT * FROM order_items WHERE order_id=?").all(orderRow.id) as any[];

      const existingReturnsRaw = db.prepare(`
        SELECT id, return_number, total_refund, created_at, status, reason
        FROM returns 
        WHERE order_id=? OR invoice_number=?
      `).all(orderRow.id, orderRow.invoice_number) as any[];

      const existingReturns = existingReturnsRaw.map(ret => ({
        ...ret,
        created_at: (function(d: string){
          if(!d) return d;
          let s = String(d).trim();
          if(s.includes(" ")) s = s.replace(" ", "T");
          if(!s.endsWith("Z") && !s.match(/[+-]\d{2}:\d{2}$/)) s += "Z";
          return s;
        })(ret.created_at)
      }));

      const returnedQtyRows = db.prepare(`
        SELECT product_id, SUM(quantity) as returned_qty
        FROM return_items ri
        JOIN returns r ON r.id = ri.return_id
        WHERE r.order_id = ? OR r.invoice_number = ?
        GROUP BY product_id
      `).all(orderRow.id, orderRow.invoice_number) as any[];

      const returnedQtyMap: Record<number, number> = {};
      for (const row of returnedQtyRows) {
        if (row.product_id) {
          returnedQtyMap[row.product_id] = Number(row.returned_qty || 0);
        }
      }

      const itemsWithQty = items.map(i => {
        const returnedQuantity = returnedQtyMap[i.product_id] || 0;
        const remainingQuantity = Math.max(0, i.quantity - returnedQuantity);
        return {
          id: i.id,
          productId: i.product_id,
          productName: i.product_name,
          quantity: i.quantity,
          returnedQuantity,
          remainingQuantity,
          unitPrice: i.unit_price,
          total: i.total,
          categoryId: i.category_id,
          categoryName: i.category_name,
        };
      });

      const fullyReturned = itemsWithQty.length > 0 && itemsWithQty.every(item => item.remainingQuantity <= 0);
      const partiallyReturned = existingReturns.length > 0 && !fullyReturned;

      return {
        id: orderRow.id,
        invoiceNumber: orderRow.invoice_number,
        total: orderRow.total,
        subtotal: orderRow.subtotal,
        discount: orderRow.discount,
        tax: orderRow.tax,
        paymentMethod: orderRow.payment_method,
        orderType: orderRow.order_type ?? "dine-in",
        tableNumber: orderRow.table_number,
        note: orderRow.note,
        createdAt: (function(d: string){
          if(!d) return d;
          let s = String(d).trim();
          if(s.includes(" ")) s = s.replace(" ", "T");
          if(!s.endsWith("Z") && !s.match(/[+-]\d{2}:\d{2}$/)) s += "Z";
          return s;
        })(orderRow.created_at),
        cashierName: orderRow.user_name ?? "الكاشير",
        userId: orderRow.user_id,
        customerName: orderRow.customer_name ?? null,
        alreadyReturned: existingReturns.length > 0,
        partiallyReturned,
        fullyReturned,
        previousReturns: existingReturns,
        items: itemsWithQty,
      };
    });

    res.json(results.length === 1 ? results[0] : results);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

router.get("/orders/:id", (req, res) => {
  const order = db.prepare(`
    SELECT o.*, u.name as user_name, c.name as customer_name
    FROM orders o LEFT JOIN users u ON u.id=o.user_id LEFT JOIN customers c ON c.id=o.customer_id
    WHERE o.id=?
  `).get(req.params.id) as any;
  if (!order) { res.status(404).json({ error: "غير موجود" }); return; }
  const items = db.prepare("SELECT * FROM order_items WHERE order_id=?").all(order.id) as any[];
  res.json(formatOrder(order, items));
});

router.delete("/orders/:id", (req, res) => {
  const user = getAuthUser(req);
  if (!user || (user.role !== "admin" && user.role !== "developer")) { res.status(403).json({ error: "غير مصرح" }); return; }
  if (!requireGranularPermission(user, res, "perm_cancel_invoice", "ليس لديك صلاحية إلغاء أو حذف الفواتير")) return;
  db.prepare("DELETE FROM orders WHERE id=?").run(req.params.id);
  res.status(204).send();
});

export default router;
