import { Router } from "express";
import { db } from "../lib/sqlite";
import { getAuthUser } from "./auth";

const router = Router();

function getDevFilterClause(user: any, alias = ""): string {
  if (user && user.role === "developer") return "";
  const devIds = (db.prepare("SELECT id FROM users WHERE role='developer' OR username='developer'").all() as { id: number }[])
    .map(r => Number(r.id))
    .filter(id => Number.isFinite(id));
  if (devIds.length === 0) return "";
  const col = alias ? `${alias}.user_id` : "user_id";
  return ` AND (${col} IS NULL OR ${col} NOT IN (${devIds.join(",")})) `;
}

router.get("/dashboard/summary", (req, res) => {
  const user = getAuthUser(req);
  const today = new Date().toISOString().slice(0, 10);
  const nextDay = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const monthStart = today.slice(0, 7) + "-01";

  const devFilter = getDevFilterClause(user);
  const devFilterO = getDevFilterClause(user, "o");

  const todayStats = db.prepare(`
    SELECT COALESCE(SUM(total),0) as sales, COUNT(*) as orders
    FROM orders WHERE created_at >= ? AND created_at < ? ${devFilter}
  `).get(today, nextDay) as any;

  const todayProfit = db.prepare(`
    SELECT COALESCE(SUM((oi.unit_price - COALESCE(p.cost,0)) * oi.quantity), 0) as profit
    FROM order_items oi
    JOIN orders o ON o.id=oi.order_id
    LEFT JOIN products p ON p.id=oi.product_id
    WHERE o.created_at >= ? AND o.created_at < ? ${devFilterO}
  `).get(today, nextDay) as any;

  const monthStats = db.prepare(`
    SELECT COALESCE(SUM(total),0) as sales, COUNT(*) as orders
    FROM orders WHERE created_at >= ? ${devFilter}
  `).get(monthStart) as any;

  const totalProducts = (db.prepare("SELECT COUNT(*) as c FROM products WHERE active=1").get() as any).c;
  const totalCustomers = (db.prepare("SELECT COUNT(*) as c FROM customers").get() as any).c;

  res.json({
    todaySales: todayStats.sales,
    todayOrders: todayStats.orders,
    todayProfit: todayProfit.profit,
    monthSales: monthStats.sales,
    monthOrders: monthStats.orders,
    totalProducts,
    totalCustomers,
  });
});

router.get("/dashboard/top-products", (req, res) => {
  const user = getAuthUser(req);
  const monthStart = new Date().toISOString().slice(0, 7) + "-01";
  const devFilterO = getDevFilterClause(user, "o");

  const rows = db.prepare(`
    SELECT oi.product_id as productId, oi.product_name as productName,
           SUM(oi.quantity) as totalQty, SUM(oi.total) as totalRevenue
    FROM order_items oi
    JOIN orders o ON o.id=oi.order_id
    WHERE o.created_at >= ? ${devFilterO}
    GROUP BY oi.product_id, oi.product_name
    ORDER BY totalQty DESC LIMIT 10
  `).all(monthStart);
  res.json(rows);
});

router.get("/dashboard/sales-by-hour", (req, res) => {
  const user = getAuthUser(req);
  const today = new Date().toISOString().slice(0, 10);
  const nextDay = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const devFilter = getDevFilterClause(user);

  const rows = db.prepare(`
    SELECT CAST(strftime('%H', created_at) AS INTEGER) as hour,
           COALESCE(SUM(total),0) as total, COUNT(*) as orders
    FROM orders
    WHERE created_at >= ? AND created_at < ? ${devFilter}
    GROUP BY hour ORDER BY hour
  `).all(today, nextDay);

  const result = Array.from({ length: 24 }, (_, h) => {
    const found = (rows as any[]).find(r => r.hour === h);
    return { hour: h, total: found?.total ?? 0, orders: found?.orders ?? 0 };
  });
  res.json(result);
});

export default router;
