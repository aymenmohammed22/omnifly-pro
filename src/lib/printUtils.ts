import QRCode from "qrcode";
import { detectLanguageFromCountry, type VisaLangCode } from "./visaLanguage";

export function printGenericDocument(title: string, data: any, settings: any) {
  const s = settings || {};
  const accentColor = s.accentColor || "#1e293b";
  const bizName = s.companyName || "OmniSystem Pro";
  const subtitle = s.companySubtitle || "";
  const logo = (s.printLogo !== "false" && s.logoUrl) ? `<img src="${s.logoUrl}" style="max-height:80px;object-fit:contain;" alt="Logo" />` : "";
  
  let contentHtml = "";

  if (data) {
    if (data.supplier && data.invoices) {
      // Specialized layout for Supplier Statement
      contentHtml += `
        <div style="margin-bottom:20px; padding:15px; border:1px solid #e2e8f0; border-radius:8px; background:#f8fafc;">
          <table style="width:100%; font-size:12px;">
            <tr>
              <td><strong>اسم المورد:</strong> ${data.supplier.name}</td>
              <td><strong>كود المورد:</strong> ${data.supplier.code || '---'}</td>
              <td><strong>الهاتف:</strong> ${data.supplier.phone || '---'}</td>
              <td><strong>الرصيد الحالي:</strong> <span style="color:${data.supplier.balance > 0 ? '#16a34a' : data.supplier.balance < 0 ? '#dc2626' : '#000'}; font-weight:bold; font-size:14px;" dir="ltr">${Number(data.supplier.balance).toFixed(2)} ر.س</span></td>
            </tr>
          </table>
        </div>
        <h3 style="color:${accentColor}; border-bottom:2px solid ${accentColor}; padding-bottom:5px; margin-bottom:15px;">حركة الفواتير</h3>
        <table class="data-table">
          <thead>
            <tr>
              <th>تاريخ الفاتورة</th>
              <th>رقم الفاتورة</th>
              <th>المبلغ</th>
              <th>الملاحظات</th>
            </tr>
          </thead>
          <tbody>
            ${data.invoices.length > 0 ? data.invoices.map((inv: any, idx: number) => `
              <tr>
                <td>${new Date(inv.invoice_date || inv.created_at).toLocaleDateString('ar-SA')}</td>
                <td>${inv.invoice_number || inv.id}</td>
                <td style="font-weight:bold" dir="ltr">${Number(inv.total).toFixed(2)}</td>
                <td>${inv.notes || '---'}</td>
              </tr>
            `).join('') : `<tr><td colspan="4" style="text-align:center;">لا توجد فواتير</td></tr>`}
          </tbody>
        </table>
      `;
    } else {
      // Generic Layout for anything else (like Purchase Orders, Receipts, etc)
      contentHtml += `<div style="margin-bottom:20px; padding:15px; border:1px solid #e2e8f0; border-radius:8px; background:#f8fafc;">`;
      
      const tableRows: string[] = [];
      const arraysToRender: {title: string, items: any[]}[] = [];

      Object.entries(data).forEach(([key, value]) => {
        // Exclude system keys
        if (key === 'id' || key === 'created_at' || key === 'updated_at') return;

        if (Array.isArray(value)) {
          arraysToRender.push({ title: key, items: value });
        } else if (typeof value === 'object' && value !== null) {
          tableRows.push(`<tr><td style="font-weight:bold; width:150px;">${key}</td><td><pre style="margin:0;font-family:inherit;">${JSON.stringify(value)}</pre></td></tr>`);
        } else {
          tableRows.push(`<tr><td style="font-weight:bold; width:150px;">${key}</td><td>${value}</td></tr>`);
        }
      });

      if (tableRows.length > 0) {
        contentHtml += `<table style="width:100%; font-size:12px; line-height:2;"><tbody>${tableRows.join('')}</tbody></table>`;
      }
      contentHtml += `</div>`;

      // Render Arrays as Tables
      arraysToRender.forEach(arr => {
        if (arr.items.length === 0) return;
        contentHtml += `<h3 style="color:${accentColor}; border-bottom:2px solid ${accentColor}; padding-bottom:5px; margin-bottom:15px;">${arr.title}</h3>`;
        contentHtml += `<table class="data-table"><thead><tr>`;
        const headers = Object.keys(arr.items[0] || {}).filter(k => k !== 'id' && !k.endsWith('_id'));
        headers.forEach(h => {
          contentHtml += `<th>${h}</th>`;
        });
        contentHtml += `</tr></thead><tbody>`;
        arr.items.forEach((item: any) => {
          contentHtml += `<tr>`;
          headers.forEach(h => {
            const v = item[h];
            contentHtml += `<td>${typeof v === 'object' ? JSON.stringify(v) : v}</td>`;
          });
          contentHtml += `</tr>`;
        });
        contentHtml += `</tbody></table>`;
      });
    }
  }

  const html = `
<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8">
  <title>${title}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;700;900&display=swap');
    body { font-family: 'Cairo', sans-serif; color: #000; margin: 0; padding: 30px; font-size: 13px; line-height: 1.6; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid ${accentColor}; padding-bottom: 20px; margin-bottom: 30px; }
    .header-right { text-align: right; flex: 1; }
    .header-center { text-align: center; flex: 1; }
    .header-left { text-align: left; flex: 1; }
    .biz-name { font-weight: 900; font-size: 24px; color: ${accentColor}; margin-bottom: 5px; }
    .biz-sub { font-weight: 700; font-size: 14px; color: #475569; }
    .doc-title { font-size: 18px; font-weight: 900; background: ${accentColor}; color: #fff; padding: 6px 24px; border-radius: 20px; display: inline-block; margin-top: 10px; }
    .data-table { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
    .data-table th, .data-table td { border: 1px solid #cbd5e1; padding: 10px; text-align: right; }
    .data-table th { background-color: #f8fafc; color: #0f172a; font-weight: 900; }
    .footer { display: flex; justify-content: space-between; border-top: 2px solid ${accentColor}; padding-top: 20px; margin-top: 50px; font-weight: bold; font-size: 12px; color: #475569; }
    .signatures { display: flex; justify-content: space-between; margin-top: 80px; text-align: center; }
    .sig-box { width: 25%; }
    .sig-line { border-top: 1px solid #000; padding-top: 5px; font-weight: bold; }
    @media print {
      body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="header-right">
      <div class="biz-name">${bizName}</div>
      <div class="biz-sub">${subtitle}</div>
    </div>
    <div class="header-center">
      ${logo}
      <br/>
      <div class="doc-title">${title}</div>
    </div>
    <div class="header-left">
      <div style="font-weight:bold;">تاريخ الإصدار:</div>
      <div>${new Date().toLocaleDateString('ar-SA')}</div>
    </div>
  </div>

  <div style="text-align:center; font-weight:bold; font-size:16px; margin-bottom:30px; color:#334155;">
    ${title.includes('مورد') || title.includes('عميل') ? (s.customerHeaderText || '') : (s.reportHeaderText || '')}
  </div>

  ${contentHtml}

  <div class="signatures">
    <div class="sig-box"><div class="sig-line">توقيع المستلم / المعتمد</div></div>
    <div class="sig-box"><div class="sig-line">الختم الرسمي</div></div>
    <div class="sig-box"><div class="sig-line">توقيع الإدارة / المحاسب</div></div>
  </div>

  <div class="footer">
    <div>${s.reportFooterText || 'تمت الطباعة بواسطة OmniSystem Pro'}</div>
    <div>${s.voucherFooterText || ''}</div>
  </div>
</body>
</html>
  `;

  const printWin = window.open("", "_blank");
  if (!printWin) {
    fallbackIframePrint(html);
    return;
  }
  printWin.document.write(html);
  printWin.document.close();
  printWin.focus();
  setTimeout(() => {
    printWin.print();
  }, 600);
}

/**
 * Universal A4 Printing Helper
 * Opens print window or falls back to hidden iframe to prevent popup-blocker failures.
 */
export function printA4Html(htmlContent: string, title: string = "مستند A4 معتمد") {
  // If the content already contains a full html document, make sure we clean any duplicate or broken print scripts
  let cleanContent = htmlContent;
  
  const fullHtml = cleanContent.includes("<!DOCTYPE html>") ? cleanContent : `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8">
  <title>${title}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Tajawal:wght@400;500;700;800;900&display=swap');
    @page {
      size: A4 portrait;
      margin: 10mm;
    }
    * { box-sizing: border-box; }
    body {
      font-family: 'Tajawal', 'Cairo', 'Segoe UI', Tahoma, sans-serif;
      color: #0f172a;
      background: #ffffff !important;
      margin: 0;
      padding: 10px;
      font-size: 10pt;
      line-height: 1.4;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .no-print { display: none !important; }
    table { width: 100%; border-collapse: collapse; margin: 8px 0; }
    th, td { border: 1px solid #94a3b8 !important; padding: 6px 8px !important; text-align: right !important; }
    th { background-color: #f1f5f9 !important; font-weight: bold !important; color: #0f172a !important; }
    @media print {
      body { padding: 0 !important; background: #fff !important; }
    }
  </style>
</head>
<body>
  ${cleanContent}
</body>
</html>`;

  // Always use iframe printing in sandboxed/iframe preview environments to prevent blank popup window issues
  fallbackIframePrint(fullHtml);
}

function fallbackIframePrint(html: string) {
  let iframe = document.getElementById("print-a4-hidden-iframe") as HTMLIFrameElement;
  if (iframe) {
    iframe.remove();
  }
  
  iframe = document.createElement("iframe");
  iframe.id = "print-a4-hidden-iframe";
  iframe.style.position = "fixed";
  iframe.style.top = "0";
  iframe.style.left = "0";
  iframe.style.width = "100%";
  iframe.style.height = "100%";
  iframe.style.zIndex = "-99999";
  iframe.style.opacity = "0";
  iframe.style.pointerEvents = "none";
  iframe.style.border = "none";
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document || iframe.contentDocument;
  if (doc) {
    doc.open();
    doc.write(html);
    doc.close();
    
    // Give fonts and layout a solid frame to render before triggering print
    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch (e) {
        console.error("Print invocation error:", e);
      }
    }, 450);
  }
}

/**
 * Save Document as PDF File directly (Desktop File System & Web Browser fallback)
 * Allows choosing path and file name or automatic name without triggering print dialog!
 */
export async function saveA4PdfToFile(
  htmlContent: string,
  title: string = "مستند_PDF",
  defaultFileName?: string,
  options?: { landscape?: boolean; pageSize?: string }
): Promise<{ success: boolean; canceled?: boolean; filePath?: string; fileName?: string; error?: string }> {
  const cleanTitle = title.replace(/[\\/:*?"<>|]/g, "_").trim();
  const baseName = (defaultFileName || cleanTitle || "مستند").replace(/\.pdf$/i, "");
  const fileName = `${baseName}.pdf`;

  const fullHtml = htmlContent.includes("<!DOCTYPE html>") ? htmlContent : `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8">
  <title>${cleanTitle}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Tajawal:wght@400;500;700;800;900&display=swap');
    @page {
      size: ${options?.pageSize || 'A4'} ${options?.landscape ? 'landscape' : 'portrait'};
      margin: 10mm;
    }
    * { box-sizing: border-box; }
    body {
      font-family: 'Tajawal', 'Cairo', 'Segoe UI', Tahoma, sans-serif;
      color: #0f172a;
      background: #ffffff !important;
      margin: 0;
      padding: 10px;
      font-size: 10pt;
      line-height: 1.4;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .no-print { display: none !important; }
    table { width: 100%; border-collapse: collapse; margin: 8px 0; }
    th, td { border: 1px solid #94a3b8 !important; padding: 6px 8px !important; text-align: right !important; }
    th { background-color: #f1f5f9 !important; font-weight: bold !important; color: #0f172a !important; }
    @media print {
      body { padding: 0 !important; background: #fff !important; }
    }
  </style>
</head>
<body>
  ${htmlContent}
</body>
</html>`;

  // 1. Electron Desktop Environment: Native File Save Dialog & High-Res PDF Rendering directly to disk
  if (typeof window !== "undefined" && (window as any).electronAPI?.savePdf) {
    try {
      const result = await (window as any).electronAPI.savePdf({
        html: fullHtml,
        title: cleanTitle,
        defaultFileName: fileName,
        pageSize: options?.pageSize || "A4",
        landscape: options?.landscape || false
      });
      return result;
    } catch (err: any) {
      console.error("Electron savePdf failed:", err);
      // fallback to client-side PDF creation
    }
  }

  // 2. Web Browser: High-Resolution Client-side PDF Generation via html2canvas & jsPDF
  const container = document.createElement("div");
  try {
    container.id = "omni-pdf-capture-root";
    container.style.position = "fixed";
    container.style.left = "0";
    container.style.top = "0";
    container.style.width = options?.landscape ? "1122px" : "794px";
    container.style.background = "#ffffff";
    container.style.color = "#0f172a";
    container.style.padding = "20px";
    container.style.zIndex = "-9999";
    container.style.opacity = "0";
    container.style.pointerEvents = "none";
    container.style.fontFamily = "'Tajawal', 'Cairo', 'Segoe UI', Tahoma, sans-serif";
    container.style.letterSpacing = "0";
    container.style.lineHeight = "1.45";
    container.dir = "rtl";

    // Extract styles and body cleanly when full HTML document is supplied so `body` CSS targets the capture container
    let extractedStyles = "";
    let bodyContent = fullHtml;
    try {
      const parsed = new DOMParser().parseFromString(fullHtml, "text/html");
      const styleEls = Array.from(parsed.querySelectorAll("style"));
      extractedStyles = styleEls
        .map((el) => el.textContent || "")
        .join("\n")
        .replace(/@import\s+url\([^)]+\)\s*;?/gi, "")
        .replace(/(^|[},\s])body(?=[\s{,:])/gi, "$1#omni-pdf-capture-root");
      if (parsed.body && parsed.body.innerHTML.trim()) {
        const clonedBody = parsed.body.cloneNode(true) as HTMLElement;
        clonedBody.querySelectorAll("style, script, .no-print").forEach((el) => el.remove());
        bodyContent = clonedBody.innerHTML;
      }
    } catch {
      bodyContent = fullHtml;
    }

    container.innerHTML = `${extractedStyles ? `<style>${extractedStyles}</style>` : ""}${bodyContent}`;
    container.querySelectorAll("script, .no-print").forEach((el) => el.remove());
    document.body.appendChild(container);

    // Wait for fonts & images before capturing
    if (document.fonts && document.fonts.ready) {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    }
    const imgs = Array.from(container.querySelectorAll("img"));
    if (imgs.length > 0) {
      await Promise.all(
        imgs.map((img) => {
          img.crossOrigin = "anonymous";
          if (img.complete) return Promise.resolve();
          return new Promise<void>((resolve) => {
            const done = () => resolve();
            img.addEventListener("load", done, { once: true });
            img.addEventListener("error", () => {
              // On error, hide image to prevent tainted canvas
              img.style.display = "none";
              resolve();
            }, { once: true });
            setTimeout(done, 2000);
          });
        })
      );
    }
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    );

    let canvas: HTMLCanvasElement;
    try {
      const { default: html2canvas } = await import("html2canvas");
      canvas = await html2canvas(container, {
        scale: 2,
        useCORS: true,
        allowTaint: false,
        logging: false,
        backgroundColor: "#ffffff",
        windowWidth: options?.landscape ? 1122 : 794,
        onclone: (_clonedDoc, clonedRoot) => {
          const arabicPattern = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
          const allNodes = clonedRoot.querySelectorAll<HTMLElement>("*");
          allNodes.forEach((node) => {
            const text = node.textContent || "";
            const style = window.getComputedStyle(node);
            if (arabicPattern.test(text)) {
              if (style.letterSpacing && style.letterSpacing !== "normal" && style.letterSpacing !== "0px") {
                node.style.letterSpacing = "0px";
              }
              const hasOnlyTextChildren = node.children.length === 0 || (node.children.length <= 2 && node.clientHeight > 0 && node.clientHeight < 65);
              if (hasOnlyTextChildren && (style.overflow === "hidden" || style.overflowY === "hidden" || style.textOverflow === "ellipsis")) {
                node.style.overflow = "visible";
                node.style.overflowX = "visible";
                node.style.overflowY = "visible";
                node.style.textOverflow = "clip";
                node.style.whiteSpace = "normal";
                if (parseFloat(style.lineHeight) && parseFloat(style.fontSize) && parseFloat(style.lineHeight) < parseFloat(style.fontSize) * 1.35) {
                  node.style.lineHeight = "1.45";
                }
              }
            }
          });
        },
      });
    } catch (canvasErr) {
      console.warn("html2canvas error, falling back to iframe print for PDF:", canvasErr);
      fallbackIframePrint(fullHtml);
      return {
        success: true,
        fileName: fileName,
        filePath: "تم فتح نافذة الطباعة (اختر 'حفظ بتنسيق PDF')"
      };
    }

    if (!canvas || canvas.width <= 0 || canvas.height <= 0) {
      fallbackIframePrint(fullHtml);
      return {
        success: true,
        fileName: fileName,
        filePath: "تم فتح نافذة الطباعة (اختر 'حفظ بتنسيق PDF')"
      };
    }

    const { jsPDF } = await import("jspdf");
    const orientation = options?.landscape ? "landscape" : "portrait";
    const pdf = new jsPDF({
      orientation,
      unit: "mm",
      format: (options?.pageSize?.toLowerCase() as any) || "a4"
    });

    const pdfWidth = pdf.internal.pageSize.getWidth();
    const pdfHeight = pdf.internal.pageSize.getHeight();
    const imgWidth = pdfWidth;
    const imgHeight = (canvas.height * pdfWidth) / canvas.width;

    let imgData: string;
    try {
      imgData = canvas.toDataURL("image/jpeg", 0.96);
    } catch (toDataUrlErr) {
      console.warn("canvas.toDataURL failed (likely tainted), falling back to print:", toDataUrlErr);
      fallbackIframePrint(fullHtml);
      return {
        success: true,
        fileName: fileName,
        filePath: "تم فتح نافذة الطباعة (اختر 'حفظ بتنسيق PDF')"
      };
    }

    let heightLeft = imgHeight;
    let position = 0;

    pdf.addImage(imgData, "JPEG", 0, position, imgWidth, imgHeight);
    heightLeft -= pdfHeight;

    // 2mm threshold prevents spurious blank extra page caused by sub-pixel rounding
    while (heightLeft > 2) {
      position -= pdfHeight;
      pdf.addPage();
      pdf.addImage(imgData, "JPEG", 0, position, imgWidth, imgHeight);
      heightLeft -= pdfHeight;
    }

    pdf.save(fileName);

    return {
      success: true,
      fileName: fileName,
      filePath: "مجلد التنزيلات (Downloads)"
    };
  } catch (err: any) {
    console.error("Client-side PDF save error, falling back to print:", err);
    fallbackIframePrint(fullHtml);
    return {
      success: true,
      fileName: fileName,
      filePath: "تم تحويل التصدير لنافذة الحفظ كـ PDF (اختر Save as PDF)"
    };
  } finally {
    if (container.parentNode) {
      container.parentNode.removeChild(container);
    }
  }
}

export const saveA4HtmlAsPdf = saveA4PdfToFile;

export function generateStatementA4Html(params: {
  partyType: "employee" | "customer" | "supplier" | "account" | "user" | string;
  party: any;
  startDate?: string;
  endDate?: string;
  previousBalance?: number;
  currentBalance?: number;
  transactions?: any[];
  settings?: any;
  docTitle?: string;
  currency?: string;
  currencySummaries?: any;
}) {
  const { partyType, party, startDate, endDate, previousBalance = 0, currentBalance = 0, transactions = [], settings = {}, docTitle, currency = "all", currencySummaries } = params;
  
  const fromDate = startDate ? new Date(startDate).toLocaleDateString('ar-EG') : "بداية التعامل";
  const toDate = endDate ? new Date(endDate).toLocaleDateString('ar-EG') : new Date().toLocaleDateString('ar-EG');
  const issueDateStr = new Date().toLocaleDateString('ar-EG');
  const issueTimeStr = new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' });

  let totalDebit = 0;
  let totalCredit = 0;
  transactions.forEach((t: any) => {
    totalDebit += Number(t.debit || 0);
    totalCredit += Number(t.credit || 0);
  });

  const fmt = (v: number) => Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const companyName = settings?.company_name || settings?.companyName || "OmniFly Pro — إدارة الطيران والعمليات المحاسبية";
  const companyPhone = settings?.phone || settings?.companyPhone || "";
  const companyAddress = settings?.address || settings?.companyAddress || "";

  // ─────────────────────────────────────────────────────────────
  // 1. DEDICATED COMPREHENSIVE EMPLOYEE STATEMENT (كشف حساب تفصيلي شامل للموظف)
  // ─────────────────────────────────────────────────────────────
  if (partyType === "employee") {
    const empName = party?.name || "الموظف";
    const empNumber = party?.employee_number || `#${party?.id || '---'}`;
    const empPosition = party?.position || "موظف";
    const empDepartment = party?.department_name || "القسم العام";
    const empBasicSalary = party?.basic_salary || 0;
    const empPhone = party?.phone || "---";
    const empHireDate = party?.hire_date ? new Date(party.hire_date).toLocaleDateString('ar-EG') : "---";
    const empStatus = party?.active !== false && party?.active !== 0 ? "على رأس العمل (نشط)" : "غير نشط / منتهي العقد";

    // Helper to format movement type for employees
    const getEmployeeMovementType = (t: any) => {
      if (t.source === "hr_loan") return "سلفة نقدية / عهدة";
      if (t.source === "hr_penalty") return "خصم جزاء ومخالفة";
      if (t.source === "hr_absence") return "خصم غياب";
      if (t.source === "hr_delay") return "خصم تأخير دوام";
      if (t.source === "hr_unpaid_leave") return "خصم إجازة غير مدفوعة";
      if (t.source === "hr_overtime") return "مستحق عمل إضافي";
      if (t.source === "hr_entitlement") return "استحقاق / مكافأة";
      if (t.source === "meal_deduction") return "خصم وجبات طعام";
      if (t.source === "salary_earned" || t.source === "salary_accrued") return "استحقاق راتب أساسي";
      if (t.source === "voucher") return t.debit > 0 ? "سند صرف / دفعة نقدية" : "سند قبض مالي";
      if (t.source === "manual") return "قيد تسوية يدوي";
      return t.debit > 0 ? "استقطاع / سلفة" : "استحقاق / راتب";
    };

    return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8">
  <title>كشف حساب تفصيلي شامل للموظف - ${empName}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Tajawal:wght@400;500;700;800;900&display=swap');
    @page { 
      size: A4 portrait; 
      margin: 12mm 10mm 15mm 10mm; 
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { 
      font-family: 'Tajawal', 'Cairo', 'Segoe UI', Tahoma, sans-serif; 
      color: #0f172a; 
      background: #ffffff; 
      font-size: 12.5px; 
      line-height: 1.4; 
      padding: 10px;
    }
    .emp-stmt-container { width: 100%; max-width: 210mm; margin: 0 auto; }
    
    /* Header */
    .emp-header { 
      display: flex; 
      justify-content: space-between; 
      align-items: center; 
      border-bottom: 2px solid #0f172a; 
      padding-bottom: 12px; 
      margin-bottom: 14px; 
    }
    .emp-brand h1 { font-size: 20px; font-weight: 900; color: #0f172a; }
    .emp-brand p { font-size: 11px; color: #64748b; margin-top: 2px; }
    
    .emp-doc-badge { 
      text-align: center; 
      background: #f1f5f9; 
      border: 1.5px solid #0f172a; 
      border-radius: 6px; 
      padding: 6px 16px; 
    }
    .emp-doc-badge h2 { font-size: 16px; font-weight: 900; color: #0f172a; }
    .emp-doc-badge span { font-size: 11px; font-weight: 700; color: #3b82f6; }
    
    .emp-meta { text-align: left; font-size: 11px; color: #334155; line-height: 1.5; }
    
    /* Profile Grid */
    .emp-profile-box { 
      background: #f8fafc; 
      border: 1.5px solid #cbd5e1; 
      border-radius: 6px; 
      padding: 10px 14px; 
      margin-bottom: 14px; 
    }
    .emp-profile-title { 
      font-size: 12px; 
      font-weight: 800; 
      color: #1e293b; 
      margin-bottom: 8px; 
      border-bottom: 1px dashed #cbd5e1; 
      padding-bottom: 4px;
      display: flex;
      justify-content: space-between;
    }
    .emp-profile-grid { 
      display: grid; 
      grid-template-columns: repeat(4, 1fr); 
      gap: 8px 14px; 
      font-size: 12px; 
    }
    .emp-info-item { display: flex; flex-direction: column; }
    .emp-info-label { font-size: 10.5px; color: #64748b; font-weight: 600; }
    .emp-info-value { font-size: 12px; font-weight: 800; color: #0f172a; }

    /* KPI Summary Cards */
    .emp-kpi-row { 
      display: grid; 
      grid-template-columns: repeat(4, 1fr); 
      gap: 10px; 
      margin-bottom: 14px; 
    }
    .emp-kpi-card { 
      border: 1px solid #cbd5e1; 
      border-radius: 6px; 
      padding: 8px 10px; 
      text-align: center; 
      background: #ffffff; 
    }
    .emp-kpi-card.highlight { 
      background: #eff6ff; 
      border-color: #3b82f6; 
    }
    .emp-kpi-card.due { 
      background: #ecfdf5; 
      border-color: #10b981; 
    }
    .emp-kpi-label { font-size: 11px; font-weight: 700; color: #475569; margin-bottom: 4px; }
    .emp-kpi-val { font-size: 15px; font-weight: 900; font-family: monospace; }
    .emp-kpi-sub { font-size: 10px; color: #64748b; font-weight: 600; }

    /* Transactions Table */
    table.emp-table { 
      width: 100%; 
      border-collapse: collapse; 
      margin-bottom: 15px; 
      font-size: 11.5px; 
      border: 1.5px solid #0f172a; 
    }
    table.emp-table th { 
      background: #0f172a; 
      color: #ffffff; 
      padding: 7px 6px; 
      font-weight: 800; 
      text-align: center; 
      border: 1px solid #334155; 
    }
    table.emp-table td { 
      padding: 6px 8px; 
      border: 1px solid #cbd5e1; 
      vertical-align: middle; 
    }
    table.emp-table tr:nth-child(even) { background-color: #f8fafc; }
    .td-center { text-align: center; }
    .td-num { font-family: monospace; font-weight: 700; text-align: center; }
    .td-credit { color: #047857; font-weight: 800; }
    .td-debit { color: #b91c1c; font-weight: 800; }
    .td-balance { color: #1e3a8a; font-weight: 900; font-size: 12px; }

    /* Summary Row in Table */
    .table-summary-row { background: #f1f5f9 !important; font-weight: 800; border-top: 2px solid #0f172a; }

    /* Signatures Section */
    .emp-signatures { 
      display: grid; 
      grid-template-columns: repeat(4, 1fr); 
      gap: 12px; 
      margin-top: 25px; 
      page-break-inside: avoid; 
    }
    .emp-sig-box { 
      border: 1px solid #94a3b8; 
      border-radius: 6px; 
      padding: 8px; 
      text-align: center; 
      min-height: 85px; 
      display: flex; 
      flex-direction: column; 
      justify-content: space-between; 
      background: #fafafa;
    }
    .emp-sig-title { font-size: 11px; font-weight: 800; color: #1e293b; }
    .emp-sig-line { border-bottom: 1px dashed #64748b; margin-top: 30px; }
    .emp-sig-note { font-size: 9.5px; color: #64748b; margin-top: 4px; }

    /* Bottom Disclaimer */
    .emp-footer-note { 
      margin-top: 15px; 
      padding-top: 8px; 
      border-top: 1px solid #e2e8f0; 
      display: flex; 
      justify-content: space-between; 
      font-size: 10px; 
      color: #64748b; 
    }
  </style>
</head>
<body>
  <div class="emp-stmt-container">
    <!-- Header -->
    <div class="emp-header">
      <div class="emp-brand">
        <h1>${companyName}</h1>
        <p>${companyAddress ? companyAddress + ' • ' : ''}إدارة الموارد البشرية والرواتب ${companyPhone ? '• ' + companyPhone : ''}</p>
      </div>

      <div class="emp-doc-badge">
        <h2>كشف حساب تفصيلي ومسير مستحقات موظف</h2>
        <span>الفترة من: ${fromDate} إلى: ${toDate}</span>
      </div>

      <div class="emp-meta">
        <div><strong>تاريخ الاستخراج:</strong> ${issueDateStr}</div>
        <div><strong>وقت الطباعة:</strong> ${issueTimeStr}</div>
        <div><strong>حالة الحساب:</strong> ${currentBalance >= 0 ? '<span style="color:#059669; font-weight:bold;">رصيد مستحق للموظف</span>' : '<span style="color:#dc2626; font-weight:bold;">رصيد متبقي على الموظف</span>'}</div>
      </div>
    </div>

    <!-- Employee Profile Info Box -->
    <div class="emp-profile-box">
      <div class="emp-profile-title">
        <span>👤 الملف الشخصي والبيانات الوظيفية للموظف</span>
        <span style="color: #2563eb;">رقم كشف الحساب: STMT-EMP-${party?.id || '00'}-${Date.now().toString().slice(-4)}</span>
      </div>
      <div class="emp-profile-grid">
        <div class="emp-info-item">
          <span class="emp-info-label">اسم الموظف الثلاثي:</span>
          <span class="emp-info-value">${empName}</span>
        </div>
        <div class="emp-info-item">
          <span class="emp-info-label">الرقم الوظيفي (الكود):</span>
          <span class="emp-info-value font-mono">${empNumber}</span>
        </div>
        <div class="emp-info-item">
          <span class="emp-info-label">المسمى الوظيفي:</span>
          <span class="emp-info-value">${empPosition}</span>
        </div>
        <div class="emp-info-item">
          <span class="emp-info-label">الإدارة / القسم التابع له:</span>
          <span class="emp-info-value">${empDepartment}</span>
        </div>
        <div class="emp-info-item">
          <span class="emp-info-label">الراتب الأساسي الشهري:</span>
          <span class="emp-info-value font-mono" style="color:#2563eb;">${fmt(empBasicSalary)} ريال</span>
        </div>
        <div class="emp-info-item">
          <span class="emp-info-label">رقم الهاتف / التواصل:</span>
          <span class="emp-info-value font-mono">${empPhone}</span>
        </div>
        <div class="emp-info-item">
          <span class="emp-info-label">تاريخ التعيين / المباشرة:</span>
          <span class="emp-info-value font-mono">${empHireDate}</span>
        </div>
        <div class="emp-info-item">
          <span class="emp-info-label">الحالة الوظيفية:</span>
          <span class="emp-info-value">${empStatus}</span>
        </div>
      </div>
    </div>

    <!-- Financial KPI Summary Cards -->
    <div class="emp-kpi-row">
      <div class="emp-kpi-card">
        <div class="emp-kpi-label">الرصيد الافتتاحي السابق</div>
        <div class="emp-kpi-val text-slate-700">${fmt(previousBalance)} <small style="font-size:10px;">ريال</small></div>
        <div class="emp-kpi-sub">ما قبل تاريخ ${fromDate}</div>
      </div>

      <div class="emp-kpi-card highlight">
        <div class="emp-kpi-label" style="color:#1d4ed8;">إجمالي الاستحقاقات والرواتب (+)</div>
        <div class="emp-kpi-val text-blue-700 font-bold">${fmt(totalCredit)} <small style="font-size:10px;">ريال</small></div>
        <div class="emp-kpi-sub">رواتب، مكافآت، وبدلات مستحقة</div>
      </div>

      <div class="emp-kpi-card" style="background: #fef2f2; border-color:#f87171;">
        <div class="emp-kpi-label" style="color:#b91c1c;">إجمالي الاستقطاعات والسلف (-)</div>
        <div class="emp-kpi-val text-rose-700 font-bold">${fmt(totalDebit)} <small style="font-size:10px;">ريال</small></div>
        <div class="emp-kpi-sub">سلف، عهد، جزاءات، وغياب</div>
      </div>

      <div class="emp-kpi-card due">
        <div class="emp-kpi-label" style="color:#047857;">صافي الرصيد المستحق النهائي</div>
        <div class="emp-kpi-val text-emerald-800 font-extrabold">${fmt(currentBalance)} <small style="font-size:10px;">ريال</small></div>
        <div class="emp-kpi-sub">${currentBalance >= 0 ? 'مستحق الدفع للموظف' : 'متبقي ذمة على الموظف'}</div>
      </div>
    </div>

    <!-- Detailed Transactions Table -->
    <table class="emp-table">
      <thead>
        <tr>
          <th style="width: 4%;">م</th>
          <th style="width: 10%;">التاريخ</th>
          <th style="width: 16%;">نوع الحركة / السند</th>
          <th style="width: 27%;">البيان والشرح التفصيلي</th>
          <th style="width: 11%;">المستحق (دائن +)</th>
          <th style="width: 11%;">المستقطع (مدين -)</th>
          <th style="width: 11%;">الرصيد التراكمي</th>
          <th style="width: 10%;">الملاحظات</th>
        </tr>
      </thead>
      <tbody>
        <!-- Previous Balance Row -->
        <tr style="background-color: #f1f5f9;">
          <td class="td-center font-mono">0</td>
          <td class="td-center font-mono">${fromDate}</td>
          <td class="td-center font-bold" style="color: #475569;">رصيد افتتاحي سابق</td>
          <td style="font-weight: 600; color: #475569;">الرصيد المدور ما قبل بداية الفترة المحددة</td>
          <td class="td-num td-credit">${previousBalance > 0 ? fmt(previousBalance) : '—'}</td>
          <td class="td-num td-debit">${previousBalance < 0 ? fmt(Math.abs(previousBalance)) : '—'}</td>
          <td class="td-num td-balance" dir="ltr">${fmt(previousBalance)}</td>
          <td class="td-center text-slate-400">مدور</td>
        </tr>

        <!-- Transaction Rows -->
        ${transactions.length > 0 ? transactions.map((t: any, idx: number) => {
          const mType = getEmployeeMovementType(t);
          const isCred = Number(t.credit || 0) > 0;
          const isDeb = Number(t.debit || 0) > 0;
          return `
          <tr>
            <td class="td-center font-mono">${idx + 1}</td>
            <td class="td-center font-mono" dir="ltr">${(t.date || '').slice(0, 10)}</td>
            <td class="td-center font-bold" style="color: #1e293b;">
              <span style="display:inline-block; padding: 2px 6px; border-radius: 4px; font-size: 11px; background: ${isCred ? '#dbeafe' : '#fee2e2'}; color: ${isCred ? '#1e40af' : '#991b1b'};">
                ${mType}
              </span>
            </td>
            <td style="font-weight: 600;">${t.description || 'حركة مالية'}</td>
            <td class="td-num td-credit">${isCred ? fmt(t.credit) : '—'}</td>
            <td class="td-num td-debit">${isDeb ? fmt(t.debit) : '—'}</td>
            <td class="td-num td-balance" dir="ltr">${fmt(t.running_balance ?? t.runningBalance ?? 0)}</td>
            <td class="td-center" style="font-size: 10.5px; color: #64748b;">${t.notes || '—'}</td>
          </tr>
          `;
        }).join('') : `
          <tr>
            <td colspan="8" style="text-align: center; padding: 25px; font-weight: bold; color: #64748b; background: #f8fafc;">
              لا توجد حركات أو مسيرات مالية مسجلة لهذا الموظف خلال الفترة المحددة
            </td>
          </tr>
        `}

        <!-- Totals Row -->
        <tr class="table-summary-row">
          <td colspan="4" style="text-align: left; padding: 8px 12px; font-size: 12px;">
            <strong>إجمالي حركة الفترة الحالية:</strong> (${transactions.length} حركات)
          </td>
          <td class="td-num td-credit" style="font-size: 12.5px;">${fmt(totalCredit)}</td>
          <td class="td-num td-debit" style="font-size: 12.5px;">${fmt(totalDebit)}</td>
          <td class="td-num td-balance" style="font-size: 13px;" dir="ltr">${fmt(currentBalance)}</td>
          <td class="td-center font-bold">${currentBalance >= 0 ? 'مستحق' : 'متبقي'}</td>
        </tr>
      </tbody>
    </table>

    <!-- Official Signatures Box -->
    <div class="emp-signatures">
      <div class="emp-sig-box">
        <div class="emp-sig-title">إعداد ومراجعة شؤون الموظفين</div>
        <div class="emp-sig-line"></div>
        <div class="emp-sig-note">التوقيع والتاريخ</div>
      </div>

      <div class="emp-sig-box">
        <div class="emp-sig-title">المحاسب المالي المختص</div>
        <div class="emp-sig-line"></div>
        <div class="emp-sig-note">التوقيع والتاريخ</div>
      </div>

      <div class="emp-sig-box">
        <div class="emp-sig-title">اعتماد المدير العام / المالي</div>
        <div class="emp-sig-line"></div>
        <div class="emp-sig-note">الختم والتوقيع الرسمي</div>
      </div>

      <div class="emp-sig-box" style="border-color: #3b82f6; background: #eff6ff;">
        <div class="emp-sig-title" style="color: #1d4ed8;">إقرار وتوقيع الموظف بالاستلام</div>
        <div class="emp-sig-line" style="border-color: #3b82f6;"></div>
        <div class="emp-sig-note" style="color: #1d4ed8;">أقر بصحة الرصيد ومطابقته</div>
      </div>
    </div>

    <!-- Footer Disclaimer -->
    <div class="emp-footer-note">
      <div>هذا الكشف وثيقة مالية رسمية معتمدة من نظام ${companyName}، وأي شطب أو تعديل يدوي يلغي صحتها.</div>
      <div>صفحة 1 من 1 • كشف حساب موظف تفصيلي شامل</div>
    </div>
  </div>
</body>
</html>`;
  }

  // ─────────────────────────────────────────────────────────────
  // 2. STANDARD GENERAL STATEMENT (عملاء وموردين وحسابات عامة)
  // ─────────────────────────────────────────────────────────────
  const partyTitle = partyType === "customer" ? "العميل" : partyType === "supplier" ? "المورد" : "الحساب";
  const partyName = party?.name || "حساب عام";
  const partyCode = party?.code || party?.id || "—";
  const partyPhone = party?.phone || "—";

  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8">
  <title>كشف حساب معتمد - ${partyName}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Tajawal:wght@400;500;700;800;900&display=swap');
    @page { size: A4 portrait; margin: 12mm 10mm 15mm 10mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Tajawal', 'Cairo', sans-serif; color: #000; margin: 0; padding: 10px; font-size: 13px; }
    .stmt-container { width: 100%; max-width: 210mm; margin: 0 auto; }
    
    .stmt-top-header { text-align: center; font-weight: 900; font-size: 22px; margin-bottom: 15px; border-bottom: 2px solid #000; padding-bottom: 10px; }
    .date-row { display: flex; justify-content: space-between; align-items: center; font-weight: bold; margin-bottom: 10px; font-size: 13px; }
    
    .account-info { border: 1.5px solid #000; padding: 8px 12px; margin-bottom: 12px; background: #fafafa; }
    .account-info table { width: 100%; border: none; }
    .account-info td { padding: 3px 6px; text-align: right; font-weight: bold; }
    
    .stmt-table { width: 100%; border-collapse: collapse; margin-bottom: 15px; text-align: center; font-size: 12px; }
    .stmt-table th, .stmt-table td { border: 1px solid #000; padding: 6px 4px; font-weight: bold; }
    .stmt-table th { background-color: #f1f5f9; color: #000; }
    
    .signatures-row { margin-top: 25px; text-align: center; font-weight: bold; display: flex; justify-content: space-between; gap: 15px; }
    .sig-col { border: 1px solid #000; padding: 10px; flex: 1; min-height: 80px; display: flex; flex-direction: column; justify-content: space-between; }
    .sig-line { border-bottom: 1px dashed #000; margin-top: 30px; }
  </style>
</head>
<body>
  <div class="stmt-container">
    <div class="stmt-top-header">
      <div>${companyName}</div>
      <div style="font-size: 17px; font-weight: 800; color: #2563eb; margin-top: 4px;">كشف حساب تفصيلي معتمد</div>
    </div>
    
    <div class="date-row">
      <div>الفترة: من تاريخ ${fromDate} &nbsp;&nbsp; إلى تاريخ ${toDate}</div>
      <div>تاريخ الاستخراج: ${issueDateStr}</div>
    </div>

    <div class="account-info">
      <table>
        <tr>
          <td style="width: 15%;">رقم ${partyTitle}:</td>
          <td style="width: 35%; font-family: monospace;">${partyCode}</td>
          <td style="width: 15%;">اسم ${partyTitle}:</td>
          <td style="width: 35%; font-size: 14px;">${partyName}</td>
        </tr>
        <tr>
          <td>رقم الهاتف:</td>
          <td style="font-family: monospace;">${partyPhone}</td>
          <td>العملة المعتمدة:</td>
          <td>${currency === "all" ? "الكل (جميع العملات)" : currency === "SAR" ? "ريال سعودي (SAR)" : currency === "YER" ? "ريال يمني (YER)" : currency === "USD" ? "دولار أمريكي (USD)" : currency}</td>
        </tr>
      </table>
    </div>

    <table class="stmt-table">
      <thead>
        <tr>
          <th style="width: 5%;">م</th>
          <th style="width: 12%;">التاريخ</th>
          <th style="width: 35%;">البيان والشرح</th>
          <th style="width: 12%;">رقم المرجع / السند</th>
          <th style="width: 12%;">مدين</th>
          <th style="width: 12%;">دائن</th>
          <th style="width: 12%;">الرصيد</th>
        </tr>
      </thead>
      <tbody>
        <tr style="background: #f8fafc;">
          <td style="font-family: monospace;">0</td>
          <td style="font-family: monospace;">${fromDate}</td>
          <td style="text-align: right; padding-right: 8px;">الرصيد الافتتاحي السابق</td>
          <td>—</td>
          <td>${previousBalance > 0 ? `${fmt(previousBalance)} ${currency !== "all" ? currency : ""}` : '—'}</td>
          <td>${previousBalance < 0 ? `${fmt(Math.abs(previousBalance))} ${currency !== "all" ? currency : ""}` : '—'}</td>
          <td dir="ltr">${fmt(previousBalance)} ${currency !== "all" ? currency : ""}</td>
        </tr>
        ${transactions.length > 0 ? transactions.map((t: any, idx: number) => {
          const curStr = t.currency || "SAR";
          return `
          <tr>
            <td style="font-family: monospace;">${idx + 1}</td>
            <td dir="ltr" style="font-family: monospace;">${(t.date || '').slice(0, 10)}</td>
            <td style="text-align: right; padding-right: 8px;">${t.description || t.statement || 'حركة مالية'}</td>
            <td style="font-family: monospace;">${t.reference_id || t.id || '—'}</td>
            <td>${Number(t.debit || 0) > 0 ? `${fmt(t.debit)} ${curStr}` : '—'}</td>
            <td>${Number(t.credit || 0) > 0 ? `${fmt(t.credit)} ${curStr}` : '—'}</td>
            <td dir="ltr">${fmt(t.running_balance ?? t.runningBalance ?? 0)} ${curStr}</td>
          </tr>
          `;
        }).join('') : `
          <tr>
            <td colspan="7" style="padding: 20px; color: #64748b;">لا توجد حركات مالية مسجلة خلال الفترة المحددة</td>
          </tr>
        `}
        <tr style="background-color: #f1f5f9; font-weight: bold;">
          <td colspan="4" style="text-align: left; padding: 8px;">إجمالي العمليات:</td>
          <td>${currency !== "all" ? `${fmt(totalDebit)} ${currency}` : '—'}</td>
          <td>${currency !== "all" ? `${fmt(totalCredit)} ${currency}` : '—'}</td>
          <td dir="ltr" style="font-size: 13px; font-weight: 900; color: #1e3a8a;">${currency !== "all" ? `${fmt(currentBalance)} ${currency}` : '—'}</td>
        </tr>
      </tbody>
    </table>

    ${currency === "all" && currencySummaries ? `
    <div style="margin-top: 20px; border: 1.5px solid #000; padding: 10px; background: #fafafa; border-radius: 4px; font-size: 11px;">
      <div style="font-weight: 900; font-size: 13px; margin-bottom: 8px; border-bottom: 1px solid #000; padding-bottom: 4px; color: #1e3a8a;">
        إجمالي العمليات والأرصدة حسب العملات:
      </div>
      <table style="width: 100%; border-collapse: collapse; text-align: right;">
        <thead>
          <tr style="border-bottom: 1px solid #000; font-weight: bold; background-color: #e2e8f0;">
            <th style="padding: 4px; text-align: right; width: 40%;">العملة</th>
            <th style="padding: 4px; text-align: center; width: 20%;">إجمالي مدين</th>
            <th style="padding: 4px; text-align: center; width: 20%;">إجمالي دائن</th>
            <th style="padding: 4px; text-align: center; width: 20%;">صافي الرصيد المستحق</th>
          </tr>
        </thead>
        <tbody>
          ${Object.entries(currencySummaries).map(([cur, summary]: [string, any], idx: number) => {
            if (summary.totalDebit === 0 && summary.totalCredit === 0) return '';
            const curLabel = cur === 'SAR' ? 'ريال سعودي (SAR)' : cur === 'YER' ? 'ريال يمني (YER)' : 'دولار أمريكي (USD)';
            return `
            <tr style="border-bottom: 1px dashed #cbd5e1; font-weight: bold;">
              <td style="padding: 5px 4px; color: #1e3a8a;">${curLabel}</td>
              <td style="padding: 5px 4px; text-align: center; font-family: monospace; color: #047857;">${fmt(summary.totalDebit)}</td>
              <td style="padding: 5px 4px; text-align: center; font-family: monospace; color: #b91c1c;">${fmt(summary.totalCredit)}</td>
              <td style="padding: 5px 4px; text-align: center; font-family: monospace; font-size: 12px; color: ${summary.balance < 0 ? '#b91c1c' : '#047857'};" dir="ltr">${fmt(summary.balance)}</td>
            </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
    ` : ''}

    <div class="signatures-row">
      <div class="sig-col">
        <div>المحاسب المختص</div>
        <div class="sig-line"></div>
      </div>
      <div class="sig-col">
        <div>المدير المالي</div>
        <div class="sig-line"></div>
      </div>
      <div class="sig-col">
        <div>توقيع واستلام ${partyTitle}</div>
        <div class="sig-line"></div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

// ─────────────────────────────────────────────────────────────
// 3. PASSENGERS & PASSPORTS DIRECTORY A4 HTML (سجل المسافرين والجوازات)
// ─────────────────────────────────────────────────────────────
export function generatePassengersDirectoryA4Html(
  passengers: any[],
  options?: {
    customerName?: string;
    reportDate?: string;
    companyName?: string;
    filterTitle?: string;
  }
): string {
  const customerName = options?.customerName || "كافة العملاء والوكلاء";
  const reportDate = options?.reportDate || new Date().toISOString().slice(0, 10).replace(/-/g, "/");
  const companyName = options?.companyName || "OmniFly Pro — إدارة المسافرين والجوازات والرحلات";
  const reportTitle = options?.filterTitle || "سجل المسافرين ووثائق الجوازات (A4 PDF)";

  // Calculate stats for summary bar
  let urgentCount = 0;
  let warningCount = 0;
  let warning15Count = 0;
  let inMakkahCount = 0;

  const rowsHtml = passengers.map((p, idx) => {
    const pNameAr = p.name_ar || p.name || "---";
    const pNameEn = p.name_en || "---";
    const pPassport = p.passport_number || "---";
    const pNationality = p.nationality || "يمني";
    const pVisa = p.visa_type || "تأشيرة عمره";
    const pPhone = p.phone || "---";
    const pAgency = p.customer_name || customerName;
    const pTravelDate = (p.travel_date || p.entry_date || "---").replace(/-/g, "/");
    const pExitDate = (p.expected_exit_date || "---").replace(/-/g, "/");
    const pStatus = p.travel_status || "داخل مكة";
    const pDuration = p.program_duration_days ? `${p.program_duration_days} يوم` : (p.duration_days ? `${p.duration_days} يوم` : "---");

    if (pStatus === "داخل مكة" || !p.travel_status) inMakkahCount++;

    let daysSpent = 0;
    if (p.travel_date || p.entry_date) {
      const entryTime = new Date(p.travel_date || p.entry_date).getTime();
      if (!isNaN(entryTime)) {
        daysSpent = Math.max(0, Math.floor((Date.now() - entryTime) / (1000 * 60 * 60 * 24)));
      }
    }

    let remainingDays: number | null = null;
    if (p.remaining_days !== null && p.remaining_days !== undefined && p.remaining_days !== "") {
      remainingDays = Number(p.remaining_days);
    } else if (p.expected_exit_date) {
      const exitTime = new Date(p.expected_exit_date).getTime();
      if (!isNaN(exitTime)) {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        remainingDays = Math.ceil((exitTime - today.getTime()) / (1000 * 60 * 60 * 24));
      }
    }

    let rowStyle = "";
    let remBadge = "";
    if (remainingDays !== null) {
      if (remainingDays < 0) {
        urgentCount++;
        rowStyle = 'style="background-color: #fecaca; font-weight: bold; color: #000000;"';
        remBadge = `<span style="background:#dc2626; color:#ffffff; padding:1px 5px; border-radius:3px; font-size:9.5px;">متجاوز (${Math.abs(remainingDays)})</span>`;
      } else if (remainingDays <= 3) {
        urgentCount++;
        rowStyle = 'style="background-color: #fecaca; font-weight: bold; color: #000000;"';
        remBadge = `<span style="background:#ef4444; color:#ffffff; padding:1px 5px; border-radius:3px; font-size:9.5px;">${remainingDays} يوم (عاجل)</span>`;
      } else if (remainingDays <= 10) {
        warningCount++;
        rowStyle = 'style="background-color: #fef08a; font-weight: bold; color: #000000;"';
        remBadge = `<span style="background:#d97706; color:#ffffff; padding:1px 5px; border-radius:3px; font-size:9.5px;">${remainingDays} يوم (قريباً)</span>`;
      } else if (remainingDays <= 15) {
        warning15Count++;
        remBadge = `<span style="background:#6366f1; color:#ffffff; padding:1px 5px; border-radius:3px; font-size:9.5px;">${remainingDays} يوم (15 يوم)</span>`;
      } else {
        remBadge = `<span style="color:#059669; font-weight:bold;">${remainingDays} يوم</span>`;
      }
    } else {
      if (daysSpent >= 80) {
        urgentCount++;
        rowStyle = 'style="background-color: #fecaca; font-weight: bold; color: #000000;"';
      } else if (daysSpent >= 70) {
        warningCount++;
        rowStyle = 'style="background-color: #fef08a; font-weight: bold; color: #000000;"';
      }
      remBadge = `<span style="color:#64748b;">---</span>`;
    }

    const daysSpentBadge = daysSpent >= 80 
      ? `<span style="background:#fee2e2; color:#991b1b; border:1px solid #f87171; padding:1px 6px; border-radius:4px; font-weight:800;">${daysSpent} يوم</span>`
      : daysSpent >= 70 
      ? `<span style="background:#fef08a; color:#854d0e; border:1px solid #facc15; padding:1px 6px; border-radius:4px; font-weight:800;">${daysSpent} يوم</span>`
      : `<span style="color:#1e40af; font-weight:700;">${daysSpent} يوم</span>`;

    return `
      <tr ${rowStyle}>
        <td class="col-center font-mono">${idx + 1}</td>
        <td class="col-name font-bold">${pNameAr}</td>
        <td class="col-name font-mono text-[10.5px]">${pNameEn}</td>
        <td class="col-center font-mono font-bold">${pPassport}</td>
        <td class="col-center">${pNationality}</td>
        <td class="col-center">${pVisa}</td>
        <td class="col-center font-bold">${pStatus}</td>
        <td class="col-center font-mono">${pDuration}</td>
        <td class="col-center font-mono">${pTravelDate}</td>
        <td class="col-center font-mono font-bold">${daysSpentBadge}</td>
        <td class="col-center font-mono">${remBadge}</td>
        <td class="col-center font-mono font-bold">${pExitDate}</td>
        <td class="col-center font-mono" dir="ltr">${pPhone}</td>
        <td class="col-center font-semibold text-[10.5px]">${pAgency}</td>
      </tr>
    `;
  }).join("");

  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8">
  <title>${reportTitle} - ${customerName}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Tajawal:wght@400;500;700;800;900&display=swap');
    @page {
      size: A4 landscape;
      margin: 8mm 8mm 10mm 8mm;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Tajawal', 'Cairo', sans-serif;
      background: #ffffff;
      color: #0f172a;
      direction: rtl;
      font-size: 11px;
      line-height: 1.35;
      padding: 6px;
    }
    .dir-container { width: 100%; margin: 0 auto; }
    .dir-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 8px;
      margin-bottom: 10px;
    }
    .dir-title h1 { font-size: 17px; font-weight: 900; color: #0f172a; }
    .dir-title p { font-size: 10.5px; color: #475569; }
    .dir-badge {
      background: #f1f5f9;
      border: 1.5px solid #0f172a;
      border-radius: 6px;
      padding: 4px 16px;
      text-align: center;
    }
    .dir-badge h2 { font-size: 13.5px; font-weight: 900; color: #0f172a; }
    .dir-badge span { font-size: 10px; color: #2563eb; font-weight: 700; }

    .dir-stats {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      margin-bottom: 8px;
      background: #f8fafc;
      padding: 5px 12px;
      border: 1px solid #cbd5e1;
      border-radius: 4px;
      font-size: 10.5px;
      font-weight: bold;
    }

    table.dir-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 10.5px;
      border: 1.5px solid #0f172a;
    }
    table.dir-table th {
      background: #0f172a;
      color: #ffffff;
      padding: 6px 3px;
      font-weight: bold;
      text-align: center;
      border: 1px solid #334155;
      font-size: 10.5px;
      white-space: nowrap;
    }
    table.dir-table td {
      padding: 4px 5px;
      border: 1px solid #cbd5e1;
      text-align: right;
      vertical-align: middle;
    }
    table.dir-table tr:nth-child(even) { background-color: #f8fafc; }
    .col-center { text-align: center !important; }
    .col-name { font-weight: 700; }

    .dir-footer {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: 12px;
      padding-top: 6px;
      border-top: 1px solid #cbd5e1;
      font-size: 9.5px;
      color: #64748b;
    }
    @media print {
      body { padding: 0; }
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
  <div class="dir-container">
    <div class="dir-header">
      <div class="dir-title">
        <h1>${companyName}</h1>
        <p>إدارة المسافرين والجوازات • السجل المعتمد للرحلات والتأشيرات ومتابعة المعتمرين</p>
      </div>

      <div class="dir-badge">
        <h2>${reportTitle}</h2>
        <span>الجهة / الوكيل: ${customerName}</span>
      </div>

      <div style="font-size: 10px; text-align: left;">
        <div><strong>تاريخ التصدير:</strong> ${reportDate}</div>
        <div><strong>إجمالي السجلات:</strong> ${passengers.length} مسافر</div>
      </div>
    </div>

    <div class="dir-stats">
      <div>📊 إجمالي السجلات: <span style="color:#2563eb;">${passengers.length}</span></div>
      <div>🕋 داخل مكة المكرمة: <span style="color:#059669;">${inMakkahCount}</span></div>
      ${urgentCount > 0 ? `<div>🚨 إنذار عاجل (≤3 أيام / متجاوز): <span style="color:#dc2626;">${urgentCount}</span></div>` : ''}
      ${warningCount > 0 ? `<div>⚠️ اقتراب موعد (4-10 أيام): <span style="color:#d97706;">${warningCount}</span></div>` : ''}
      ${warning15Count > 0 ? `<div>⏱️ إنذار خروج (11-15 يوم): <span style="color:#4f46e5;">${warning15Count}</span></div>` : ''}
      <div>🏢 العميل / الوكالة المعتمدة: <span>${customerName}</span></div>
      <div>📅 تاريخ الاستخراج: <span>${reportDate}</span></div>
    </div>

    <table class="dir-table">
      <thead>
        <tr>
          <th style="width: 2.5%;">#</th>
          <th style="width: 14%;">الاسم بالعربي</th>
          <th style="width: 13%;">الاسم بالإنجليزي</th>
          <th style="width: 8%;">رقم الجواز</th>
          <th style="width: 6%;">الجنسية</th>
          <th style="width: 7%;">نوع التأشيرة</th>
          <th style="width: 7%;">حالة المسافر</th>
          <th style="width: 6%;">مدة السفر</th>
          <th style="width: 7%;">تاريخ الدخول</th>
          <th style="width: 6%;">المنقضية</th>
          <th style="width: 8%;">المتبقية</th>
          <th style="width: 7%;">الخروج المتوقع</th>
          <th style="width: 8.5%;">رقم الهاتف</th>
          <th style="width: 10%;">العميل / الوكيل</th>
        </tr>
      </thead>
      <tbody>
        ${passengers.length > 0 ? rowsHtml : `
          <tr>
            <td colspan="14" class="col-center" style="padding: 20px; color: #64748b; font-weight: bold;">
              لا توجد سجلات مسافرين مسجلة تطابق معايير البحث
            </td>
          </tr>
        `}
      </tbody>
    </table>

    <div class="dir-footer">
      <div>تم استخراج وتصدير هذا الملف كنسخة PDF معتمدة من نظام OmniFly Pro</div>
      <div>صفحة 1 من 1 • كشف وبيانات المسافرين والجوازات</div>
      <div>ختم وتوقيع قسم التأشيرات والعمليات: __________________</div>
    </div>
  </div>
</body>
</html>`;
}

// ─────────────────────────────────────────────────────────────
// 4. SINGLE PASSENGER PASSPORT CARD A4/A5 HTML (استمارة وبيانات المسافر)
// ─────────────────────────────────────────────────────────────
export function generateSinglePassengerCardA4Html(
  p: any,
  options?: { companyName?: string }
): string {
  const companyName = options?.companyName || "OmniFly Pro — نظام إدارة المسافرين والجوازات";
  const pNameAr = p.name_ar || p.name || "---";
  const pNameEn = p.name_en || "---";
  const pPassport = p.passport_number || "---";
  const pNationality = p.nationality || "يمني";
  const pVisa = p.visa_type || "تأشيرة عمره";
  const pPhone = p.phone || "---";
  const pAgency = p.customer_name || "الفرع الرئيسي";
  const pTravelDate = (p.travel_date || "---").replace(/-/g, "/");
  const pExitDate = (p.expected_exit_date || "---").replace(/-/g, "/");
  const pDuration = p.program_duration_days || p.duration_days || 90;

  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8">
  <title>بطاقة مسافر وجواز سفر - ${pNameAr}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Tajawal:wght@400;500;700;800;900&display=swap');
    @page { size: A4 portrait; margin: 15mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Tajawal', 'Cairo', sans-serif; color: #0f172a; padding: 15px; font-size: 13px; }
    .card-box { border: 2px solid #0f172a; border-radius: 8px; padding: 18px; max-width: 650px; margin: 0 auto; }
    .card-header { text-align: center; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 15px; }
    .card-header h1 { font-size: 18px; font-weight: 900; }
    .card-header h2 { font-size: 15px; color: #2563eb; font-weight: 800; margin-top: 4px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 15px; }
    .item { border: 1px solid #cbd5e1; padding: 8px 12px; border-radius: 4px; background: #f8fafc; }
    .item-label { font-size: 11px; color: #64748b; font-weight: bold; }
    .item-val { font-size: 14px; font-weight: 900; color: #0f172a; margin-top: 2px; }
    .barcode-box { text-align: center; border-top: 1.5px dashed #cbd5e1; padding-top: 15px; margin-top: 15px; }
    .barcode-sim { font-family: monospace; letter-spacing: 4px; font-size: 16px; font-weight: bold; }
  </style>
</head>
<body>
  <div class="card-box">
    <div class="card-header">
      <h1>${companyName}</h1>
      <h2>استمارة وبطاقة بيانات المسافر والجواز</h2>
      <p style="font-size: 11px; color: #64748b;">وثيقة بيانات رسمية معتمدة لحامل الجواز</p>
    </div>

    <div class="grid">
      <div class="item">
        <div class="item-label">اسم المسافر بالعربي:</div>
        <div class="item-val">${pNameAr}</div>
      </div>
      <div class="item">
        <div class="item-label">اسم المسافر بالإنجليزي:</div>
        <div class="item-val font-mono">${pNameEn}</div>
      </div>
      <div class="item">
        <div class="item-label">رقم جواز السفر:</div>
        <div class="item-val font-mono" style="color:#2563eb;">${pPassport}</div>
      </div>
      <div class="item">
        <div class="item-label">الجنسية:</div>
        <div class="item-val">${pNationality}</div>
      </div>
      <div class="item">
        <div class="item-label">نوع التأشيرة / الخدمة:</div>
        <div class="item-val">${pVisa}</div>
      </div>
      <div class="item">
        <div class="item-label">مدة البرنامج (أيام):</div>
        <div class="item-val font-mono">${pDuration} يوم</div>
      </div>
      <div class="item">
        <div class="item-label">تاريخ الدخول / السفر:</div>
        <div class="item-val font-mono">${pTravelDate}</div>
      </div>
      <div class="item">
        <div class="item-label">تاريخ الخروج المتوقع:</div>
        <div class="item-val font-mono">${pExitDate}</div>
      </div>
      <div class="item">
        <div class="item-label">الوكيل / العميل التابع له:</div>
        <div class="item-val">${pAgency}</div>
      </div>
      <div class="item">
        <div class="item-label">رقم الهاتف / التواصل:</div>
        <div class="item-val font-mono">${pPhone}</div>
      </div>
    </div>

    <div class="barcode-box">
      <div class="barcode-sim">||| | ||||| || |||||| | |||| ||| ${pPassport} |||</div>
      <p style="font-size: 10px; color: #64748b; margin-top: 6px;">تم التصدير كملف PDF معتمد • نظام إدارة المسافرين والجوازات</p>
    </div>
  </div>
</body>
</html>`;
}

export function generateTransactionA4Html(params: {
  visa: any;
  settings?: any;
  docTitle?: string;
  language?: "auto" | VisaLangCode;
}) {
  const { visa, settings = {}, docTitle, language = "auto" } = params;
  const s = settings || {};
  const resolvedLang: VisaLangCode =
    language && language !== "auto"
      ? language
      : detectLanguageFromCountry(visa?.country);
  const isRtl = resolvedLang === "ar";

  const L_TX: Record<VisaLangCode, {
    defaultTitle: string;
    voucherNo: string;
    issueDate: string;
    responsible: string;
    defaultDept: string;
    paymentMethodLabel: string;
    statusPrefix: string;
    sec1: string;
    sec1Sub: string;
    custName: string;
    custDefault: string;
    custPhone: string;
    paxAr: string;
    paxEn: string;
    passNo: string;
    nat: string;
    natDefault: string;
    sec2: string;
    sec2Sub: string;
    visaType: string;
    destCountry: string;
    stayDuration: string;
    daysSuffix: string;
    appDate: string;
    expTravel: string;
    officeLabel: string;
    officeDefault: string;
    issuedNo: string;
    borderNo: string;
    sec3: string;
    thDesc: string;
    thTotal: string;
    thMethod: string;
    thPaid: string;
    thRem: string;
    thCurr: string;
    missingDocs: string;
    notesLabel: string;
    termsTitle: string;
    term1: string;
    term2: string;
    term3: string;
    sigClient: string;
    sigName: string;
    stampText: string;
    sigAdmin: string;
    sigAccountant: string;
    footerSystem: string;
    printedAt: string;
    pageOf: string;
    addr: string;
    phone: string;
    mobile: string;
    email: string;
    cr: string;
    tax: string;
    payCash: string;
    payCredit: string;
    payBank: string;
    payCard: string;
    payCheque: string;
    stApproved: string;
    stUnderProcess: string;
    stInOffice: string;
    stPendingDocs: string;
    stAppointment: string;
    stDelivered: string;
    stRejected: string;
    stCancelled: string;
    stDefault: string;
  }> = {
    ar: {
      defaultTitle: "سند قيد واستلام معاملة خدمات سفر وتأشيرات",
      voucherNo: "رقم السند",
      issueDate: "تاريخ الإصدار",
      responsible: "الموظف المسؤول",
      defaultDept: "قسم المعاملات والتأشيرات",
      paymentMethodLabel: "طريقة السداد",
      statusPrefix: "الحالة",
      sec1: "👤 1. بيانات العميل والمسافر (صاحب الجواز)",
      sec1Sub: "الطرف الأول / المستفيد",
      custName: "اسم العميل (المفوّض)",
      custDefault: "عميل نقدي عام",
      custPhone: "هاتف العميل",
      paxAr: "اسم المسافر (عربي)",
      paxEn: "اسم المسافر (English)",
      passNo: "رقم جواز السفر",
      nat: "الجنسية",
      natDefault: "يمني",
      sec2: "🛂 2. مواصفات وبيانات التأشيرة والمعاملة",
      sec2Sub: "الجهة المنفذة والبلد",
      visaType: "نوع التأشيرة / المعاملة",
      destCountry: "دولة الوجهة",
      stayDuration: "مدة الإقامة المصرحة",
      daysSuffix: "يوم",
      appDate: "تاريخ التقديم",
      expTravel: "تاريخ السفر المتوقع",
      officeLabel: "المكتب المفوض / الشريك",
      officeDefault: "وكالتنا المباشرة",
      issuedNo: "رقم التأشيرة الصادرة",
      borderNo: "رقم الحدود",
      sec3: "💰 3. البيانات المالية وطريقة الدفع والسداد",
      thDesc: "بيان المعاملة والخدمة",
      thTotal: "سعر الخدمة (الإجمالي)",
      thMethod: "طريقة الدفع",
      thPaid: "المسدد / المقبوض",
      thRem: "المتبقي (الذمة)",
      thCurr: "العملة",
      missingDocs: "⚠️ الوثائق والمستندات الناقصة",
      notesLabel: "📌 الملاحظات ومواعيد البصمة",
      termsTitle: "تنبيهات وشروط هامة:",
      term1: "يجب على العميل والمسافر التحقق من صحة كافة البيانات المدونة في التأشيرة فور استلامها وقبل موعد السفر.",
      term2: "الوكالة مسؤولة عن إجراءات التقديم والمتابعة الرسمية، وتخضع فترات المعالجة والموافقات لاختصاص السفارات والجهات القنصلية المختصة.",
      term3: "يُعتبر هذا السند مستنداً رسمياً لإثبات المعاملة والقيد المالي وطريقة السداد المقيدة بالنظام.",
      sigClient: "توقيع واستلام العميل",
      sigName: "الاسم: ...............................",
      stampText: "الختم الرسمي المعتمد",
      sigAdmin: "مسؤول قسم التأشيرات / الإدارة",
      sigAccountant: "المحاسب المعتمد",
      footerSystem: "نظام OmniFly Pro لإدارة السفريات والسياحة والتأشيرات",
      printedAt: "تمت الطباعة بتاريخ",
      pageOf: "صفحة 1 من 1",
      addr: "العنوان",
      phone: "الهاتف",
      mobile: "الجوال",
      email: "البريد الإلكتروني",
      cr: "السجل التجاري",
      tax: "الرقم الضريبي",
      payCash: "💵 نقداً (الصندوق)",
      payCredit: "⏳ آجل (حساب العميل / ذمم)",
      payBank: "💳 تحويل بنكي",
      payCard: "💳 شبكة مدى / بطاقة",
      payCheque: "📑 شيك بنكي",
      stApproved: "✅ تم إصدار التأشيرة",
      stUnderProcess: "⏳ قيد المعالجة بالسفارة",
      stInOffice: "🏢 في المكتب (قيد التجهيز)",
      stPendingDocs: "⚠️ بانتظار استكمال الوثائق",
      stAppointment: "📅 تم حجز موعد البصمة",
      stDelivered: "🤝 تم التسليم للعميل",
      stRejected: "❌ مرفوضة من السفارة",
      stCancelled: "🚫 ملغية",
      stDefault: "قيد الإجراء",
    },
    tr: {
      defaultTitle: "Vize ve Seyahat Hizmetleri Resmi İşlem Belgesi",
      voucherNo: "Belge No",
      issueDate: "Düzenleme Tarihi",
      responsible: "Sorumlu Personel",
      defaultDept: "Vize ve İşlem Departmanı",
      paymentMethodLabel: "Ödeme Yöntemi",
      statusPrefix: "Durum",
      sec1: "👤 1. Müşteri ve Yolcu Bilgileri (Pasaport Sahibi)",
      sec1Sub: "Birinci Taraf / Başvuru Sahibi",
      custName: "Müşteri Adı",
      custDefault: "Genel Müşteri",
      custPhone: "Müşteri Telefonu",
      paxAr: "Yolcu Adı (Yerel)",
      paxEn: "Yolcu Adı (Pasaport/EN)",
      passNo: "Pasaport Numarası",
      nat: "Uyruk",
      natDefault: "Belirtilmemiş",
      sec2: "🛂 2. Vize Özellikleri ve Başvuru Detayları",
      sec2Sub: "Hedef Ülke ve Yetkili Makam",
      visaType: "Vize Türü",
      destCountry: "Hedef Ülke",
      stayDuration: "İzin Verilen Kalış Süresi",
      daysSuffix: "Gün",
      appDate: "Başvuru Tarihi",
      expTravel: "Tahmini Seyahat Tarihi",
      officeLabel: "Yetkili Ofis / Tedarikçi",
      officeDefault: "Doğrudan Acentemiz",
      issuedNo: "Düzenlenen Vize No",
      borderNo: "Sınır / Referans No",
      sec3: "💰 3. Finansal Bilgiler ve Ödeme Detayları",
      thDesc: "İşlem ve Hizmet Açıklaması",
      thTotal: "Toplam Hizmet Bedeli",
      thMethod: "Ödeme Yöntemi",
      thPaid: "Ödenen Tutar",
      thRem: "Kalan Bakiye",
      thCurr: "Para Birimi",
      missingDocs: "⚠️ Eksik Belgeler",
      notesLabel: "📌 Notlar ve Biyometri Randevusu",
      termsTitle: "Önemli Şartlar ve Bilgilendirme:",
      term1: "Müşteri ve yolcu, vizeyi teslim aldıktan hemen sonra ve seyahatten önce tüm bilgilerin doğruluğunu kontrol etmelidir.",
      term2: "Acente başvuru ve resmi takip süreçlerinden sorumludur; işlem süreleri ve onaylar ilgili Büyükelçilik/Konsolosluk takdirindedir.",
      term3: "Bu belge, sistemde kayıtlı işlemin ve mali kaydın resmi kanıtıdır.",
      sigClient: "Müşteri İmza ve Teslim",
      sigName: "Ad Soyad: ............................",
      stampText: "Resmi Acente Kaşesi",
      sigAdmin: "Vize Departmanı / Yönetim",
      sigAccountant: "Yetkili Muhasebeci",
      footerSystem: "OmniFly Pro Uluslararası Seyahat ve Vize Yönetim Sistemi",
      printedAt: "Yazdırma Tarihi",
      pageOf: "Sayfa 1 / 1",
      addr: "Adres",
      phone: "Telefon",
      mobile: "GSM",
      email: "E-posta",
      cr: "Ticaret Sicil",
      tax: "Vergi No",
      payCash: "💵 Nakit (Kasa)",
      payCredit: "⏳ Vadeli / Cari Hesap",
      payBank: "💳 Banka Havalesi",
      payCard: "💳 Kredi / Banka Kartı",
      payCheque: "📑 Çek",
      stApproved: "✅ Vize Onaylandı / Düzenlendi",
      stUnderProcess: "⏳ Konsolosluk İncelemesinde",
      stInOffice: "🏢 Ofiste Hazırlanıyor",
      stPendingDocs: "⚠️ Evrak Bekleniyor",
      stAppointment: "📅 Biyometri Randevusu Alındı",
      stDelivered: "🤝 Müşteriye Teslim Edildi",
      stRejected: "❌ Konsolosluk Tarafından Reddedildi",
      stCancelled: "🚫 İptal Edildi",
      stDefault: "İşlemde",
    },
    zh: {
      defaultTitle: "签证与旅行服务正式业务凭证",
      voucherNo: "单据编号",
      issueDate: "签发日期",
      responsible: "经办人",
      defaultDept: "签证业务部",
      paymentMethodLabel: "付款方式",
      statusPrefix: "当前状态",
      sec1: "👤 1. 客户与旅客信息（护照持有人）",
      sec1Sub: "第一方 / 申请人",
      custName: "客户名称",
      custDefault: "普通客户",
      custPhone: "客户电话",
      paxAr: "旅客姓名（本地）",
      paxEn: "旅客姓名（英文/护照）",
      passNo: "护照号码",
      nat: "国籍",
      natDefault: "---",
      sec2: "🛂 2. 签证规格与申请详情",
      sec2Sub: "办理机构与目的地国家",
      visaType: "签证类型",
      destCountry: "目的地国家",
      stayDuration: "准许停留天数",
      daysSuffix: "天",
      appDate: "递交日期",
      expTravel: "预计出行日期",
      officeLabel: "授权代办机构 / 供应商",
      officeDefault: "我司直办",
      issuedNo: "已签发签证号",
      borderNo: "入境/参考编号",
      sec3: "💰 3. 财务及付款明细",
      thDesc: "服务与业务摘要",
      thTotal: "服务总价",
      thMethod: "支付方式",
      thPaid: "已付金额",
      thRem: "未付余额",
      thCurr: "币种",
      missingDocs: "⚠️ 待补交文件",
      notesLabel: "📌 备注及指纹预约信息",
      termsTitle: "重要条款与须知：",
      term1: "客户与旅客在领取签证后及出行前，须仔细核对签证上的全部个人信息。",
      term2: "本机构负责正式递交与进度跟进，具体审核周期及签发结果以大使馆/领事馆决定为准。",
      term3: "本凭证为系统登记之业务与财务记账的正式有效凭据。",
      sigClient: "客户签收",
      sigName: "姓名：..............................",
      stampText: "机构公章",
      sigAdmin: "签证部主管 / 管理层",
      sigAccountant: "授权会计",
      footerSystem: "OmniFly Pro 国际旅行与签证管理系统",
      printedAt: "打印日期",
      pageOf: "第 1 页 / 共 1 页",
      addr: "地址",
      phone: "电话",
      mobile: "手机",
      email: "电子邮箱",
      cr: "营业执照",
      tax: "税号",
      payCash: "💵 现金",
      payCredit: "⏳ 挂账（应收账款）",
      payBank: "💳 银行转账",
      payCard: "💳 刷卡支付",
      payCheque: "📑 支票",
      stApproved: "✅ 签证已获批签发",
      stUnderProcess: "⏳ 使领馆审核中",
      stInOffice: "🏢 办公室内准备中",
      stPendingDocs: "⚠️ 等待补全资料",
      stAppointment: "📅 已预约指纹采集",
      stDelivered: "🤝 已交付客户",
      stRejected: "❌ 使领馆拒签",
      stCancelled: "🚫 已取消",
      stDefault: "办理中",
    },
    hi: {
      defaultTitle: "वीज़ा एवं यात्रा सेवाएं आधिकारिक लेनदेन वाउचर",
      voucherNo: "वाउचर संख्या",
      issueDate: "जारी करने की तिथि",
      responsible: "जिम्मेदार अधिकारी",
      defaultDept: "वीज़ा और प्रसंस्करण विभाग",
      paymentMethodLabel: "भुगतान का तरीका",
      statusPrefix: "स्थिति",
      sec1: "👤 1. ग्राहक और यात्री विवरण (पासपोर्ट धारक)",
      sec1Sub: "प्रथम पक्ष / लाभार्थी",
      custName: "ग्राहक का नाम",
      custDefault: "सामान्य ग्राहक",
      custPhone: "ग्राहक फ़ोन",
      paxAr: "यात्री का नाम (स्थानीय)",
      paxEn: "यात्री का नाम (अंग्रेज़ी/पासपोर्ट)",
      passNo: "पासपोर्ट संख्या",
      nat: "राष्ट्रीयता",
      natDefault: "---",
      sec2: "🛂 2. वीज़ा विवरण और गंतव्य जानकारी",
      sec2Sub: "कार्यालय एवं गंतव्य देश",
      visaType: "वीज़ा का प्रकार",
      destCountry: "गंतव्य देश",
      stayDuration: "अनुमत ठहरने की अवधि",
      daysSuffix: "दिन",
      appDate: "आवेदन तिथि",
      expTravel: "अपेक्षित यात्रा तिथि",
      officeLabel: "अधिकृत कार्यालय / आपूर्तिकर्ता",
      officeDefault: "सीधा एजेंसी प्रसंस्करण",
      issuedNo: "जारी वीज़ा संख्या",
      borderNo: "बॉर्डर / संदर्भ संख्या",
      sec3: "💰 3. वित्तीय और भुगतान विवरण",
      thDesc: "सेवा विवरण",
      thTotal: "कुल सेवा शुल्क",
      thMethod: "भुगतान माध्यम",
      thPaid: "भुगतान की गई राशि",
      thRem: "शेष राशि",
      thCurr: "मुद्रा",
      missingDocs: "⚠️ अपूर्ण दस्तावेज़",
      notesLabel: "📌 नोट्स और बायोमेट्रिक अपॉइंटमेंट",
      termsTitle: "महत्वपूर्ण नियम और शर्तें:",
      term1: "ग्राहक और यात्री को वीज़ा प्राप्त करते ही और यात्रा से पहले सभी विवरणों की सटीकता की जांच करनी होगी।",
      term2: "एजेंसी आवेदन और आधिकारिक अनुवर्ती कार्रवाई के लिए उत्तरदायी है; प्रसंस्करण समय और स्वीकृति संबंधित दूतावास के अधीन हैं।",
      term3: "यह वाउचर सिस्टम में दर्ज लेनदेन और वित्तीय प्रविष्टि का आधिकारिक प्रमाण है।",
      sigClient: "ग्राहक के हस्ताक्षर",
      sigName: "नाम: ...............................",
      stampText: "अधिकृत एजेंसी मुहर",
      sigAdmin: "वीज़ा विभाग प्रमुख / प्रबंधन",
      sigAccountant: "अधिकृत लेखाकार",
      footerSystem: "OmniFly Pro अंतर्राष्ट्रीय यात्रा एवं वीज़ा प्रबंधन प्रणाली",
      printedAt: "मुद्रण तिथि",
      pageOf: "पृष्ठ 1 का 1",
      addr: "पता",
      phone: "फ़ोन",
      mobile: "मोबाइल",
      email: "ईमेल",
      cr: "पंजीकरण संख्या",
      tax: "कर संख्या",
      payCash: "💵 नकद",
      payCredit: "⏳ उधार (खाता शेष)",
      payBank: "💳 बैंक ट्रांसफ़र",
      payCard: "💳 कार्ड भुगतान",
      payCheque: "📑 चेक",
      stApproved: "✅ वीज़ा स्वीकृत एवं जारी",
      stUnderProcess: "⏳ दूतावास में प्रक्रियाधीन",
      stInOffice: "🏢 कार्यालय में तैयारी के अधीन",
      stPendingDocs: "⚠️ दस्तावेज़ प्रतीक्षित",
      stAppointment: "📅 बायोमेट्रिक अपॉइंटमेंट बुक",
      stDelivered: "🤝 ग्राहक को सौंप दिया गया",
      stRejected: "❌ दूतावास द्वारा अस्वीकृत",
      stCancelled: "🚫 रद्द",
      stDefault: "प्रक्रियाधीन",
    },
    en: {
      defaultTitle: "Official Travel & Visa Services Transaction Voucher",
      voucherNo: "Voucher No.",
      issueDate: "Issue Date",
      responsible: "Handled By",
      defaultDept: "Visa & Travel Operations",
      paymentMethodLabel: "Payment Method",
      statusPrefix: "Status",
      sec1: "👤 1. Customer & Traveler Information (Passport Holder)",
      sec1Sub: "First Party / Applicant",
      custName: "Customer Name",
      custDefault: "Walk-in Customer",
      custPhone: "Customer Phone",
      paxAr: "Traveler Name (Local)",
      paxEn: "Traveler Name (Passport)",
      passNo: "Passport Number",
      nat: "Nationality",
      natDefault: "---",
      sec2: "🛂 2. Visa Specifications & Processing Details",
      sec2Sub: "Authority & Destination",
      visaType: "Visa Type",
      destCountry: "Destination Country",
      stayDuration: "Authorized Stay",
      daysSuffix: "Days",
      appDate: "Application Date",
      expTravel: "Expected Travel Date",
      officeLabel: "Delegated Office / Partner",
      officeDefault: "Direct Agency Handling",
      issuedNo: "Issued Visa No.",
      borderNo: "Border / Ref No.",
      sec3: "💰 3. Financial Summary & Payment Details",
      thDesc: "Transaction Description",
      thTotal: "Total Price",
      thMethod: "Payment Method",
      thPaid: "Paid Amount",
      thRem: "Remaining Balance",
      thCurr: "Currency",
      missingDocs: "⚠️ Missing Documents",
      notesLabel: "📌 Notes & Biometrics Appointment",
      termsTitle: "Important Terms & Conditions:",
      term1: "The customer and traveler must verify all printed visa details immediately upon receipt and prior to travel.",
      term2: "The agency handles submission and official follow-up; processing times and approvals remain at the discretion of the relevant Embassy/Consulate.",
      term3: "This voucher serves as an official record of the transaction and accounting entry.",
      sigClient: "Customer Signature",
      sigName: "Name: ...............................",
      stampText: "Official Agency Stamp",
      sigAdmin: "Visa Dept. / Management",
      sigAccountant: "Authorized Accountant",
      footerSystem: "OmniFly Pro International Travel & Visa Management System",
      printedAt: "Printed on",
      pageOf: "Page 1 of 1",
      addr: "Address",
      phone: "Phone",
      mobile: "Mobile",
      email: "Email",
      cr: "Reg. No.",
      tax: "Tax ID",
      payCash: "💵 Cash",
      payCredit: "⏳ Credit (Receivable)",
      payBank: "💳 Bank Transfer",
      payCard: "💳 Card Payment",
      payCheque: "📑 Cheque",
      stApproved: "✅ Visa Approved & Issued",
      stUnderProcess: "⏳ Under Embassy Review",
      stInOffice: "🏢 Preparing in Office",
      stPendingDocs: "⚠️ Awaiting Documents",
      stAppointment: "📅 Biometrics Scheduled",
      stDelivered: "🤝 Delivered to Client",
      stRejected: "❌ Rejected by Embassy",
      stCancelled: "🚫 Cancelled",
      stDefault: "In Progress",
    },
  };
  const T = L_TX[resolvedLang];

  const bizName = isRtl ? (s.companyName || "OmniFly Pro - للسفريات والسياحة") : (s.companyNameEn || s.companyName || "OmniFly Pro Travel & Visas");
  const subtitle = isRtl ? (s.companySubtitle || "خدمات التأشيرات وحجوزات السفر الدولية") : (s.companySubtitleEn || s.companySubtitle || T.footerSystem);
  const showLogo = s.printLogo !== "false";
  const logo = (showLogo && s.logoUrl) ? `<img src="${s.logoUrl}" style="max-height:85px;max-width:180px;object-fit:contain;" alt="Logo" />` : "";
  const accentColor = s.accentColor || "#0f172a";

  const appNum = visa.service_voucher_no || visa.application_number || visa.visa_number || `VSA-${visa.id}`;
  const title = docTitle || T.defaultTitle;

  const getPaymentLabel = (method: string) => {
    switch (method) {
      case 'cash': return T.payCash;
      case 'credit': return T.payCredit;
      case 'bank': return T.payBank;
      case 'card': return T.payCard;
      case 'cheque': return T.payCheque;
      default: return T.payCash;
    }
  };

  const getStatusLabel = (status: string) => {
    switch (status) {
      case 'approved': case 'issued': return T.stApproved;
      case 'under_process': return T.stUnderProcess;
      case 'in_office': return T.stInOffice;
      case 'pending_docs': return T.stPendingDocs;
      case 'appointment_booked': return T.stAppointment;
      case 'delivered': return T.stDelivered;
      case 'rejected': return T.stRejected;
      case 'cancelled': return T.stCancelled;
      default: return status || T.stDefault;
    }
  };

  const sellPrice = Number(visa.selling_price || 0);
  const paid = Number(visa.paid_amount || 0);
  const rem = Number(visa.remaining_balance !== undefined ? visa.remaining_balance : (sellPrice - paid));
  const curr = visa.customer_currency || "SAR";

  const headerRight = [
    { label: T.addr, value: s.companyAddress },
    { label: T.phone, value: s.companyPhone },
    { label: T.mobile, value: s.companyMobile },
    { label: T.email, value: s.companyEmail },
    { label: T.cr, value: s.companyCR },
    { label: T.tax, value: s.companyTaxNumber },
  ].filter(i => i.value);

  const baseHref = typeof window !== "undefined" && window.location?.origin ? `<base href="${window.location.origin}/" />` : "";

  return `<!DOCTYPE html>
<html dir="${isRtl ? "rtl" : "ltr"}" lang="${resolvedLang}">
<head>
  <meta charset="UTF-8">
  ${baseHref}
  <title>${title} - ${appNum}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Noto+Sans+Devanagari:wght@400;600;700&family=Noto+Sans+SC:wght@400;600;700&family=Tajawal:wght@400;500;700;800;900&display=swap');
    @page {
      size: A4 portrait;
      margin: 10mm;
    }
    * { box-sizing: border-box; }
    body {
      font-family: 'Tajawal', 'Cairo', 'Noto Sans SC', 'Noto Sans Devanagari', sans-serif;
      color: #0f172a;
      background: #ffffff;
      margin: 0;
      padding: 5px;
      font-size: 10pt;
      line-height: 1.4;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    .voucher-container {
      width: 100%;
      max-width: 200mm;
      margin: 0 auto;
      border: 1px solid #cbd5e1;
      padding: 16px;
      border-radius: 8px;
    }
    .header-box {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 2px solid ${accentColor};
      padding-bottom: 12px;
      margin-bottom: 12px;
    }
    .header-right { flex: 1.2; text-align: ${isRtl ? "right" : "left"}; font-size: 8.5pt; color: #334155; }
    .header-center { flex: 1.2; text-align: center; }
    .header-left { flex: 1.2; text-align: ${isRtl ? "left" : "right"}; font-size: 8.5pt; color: #334155; }
    .biz-name { font-size: 15pt; font-weight: 900; color: ${accentColor}; margin-bottom: 2px; }
    .biz-sub { font-size: 9pt; font-weight: 700; color: #475569; }
    
    .doc-banner {
      background: ${accentColor};
      color: #ffffff;
      text-align: center;
      padding: 6px 12px;
      border-radius: 6px;
      font-size: 13pt;
      font-weight: 800;
      margin-bottom: 14px;
      letter-spacing: 0;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    
    .section-box {
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      margin-bottom: 12px;
      overflow: hidden;
    }
    .section-header {
      background: #f1f5f9;
      padding: 6px 10px;
      font-size: 9.5pt;
      font-weight: 800;
      color: #0f172a;
      border-bottom: 1px solid #e2e8f0;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .section-body {
      padding: 10px;
      font-size: 9.5pt;
    }
    
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 16px; }
    .grid-3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px 12px; }
    .grid-4 { display: grid; grid-template-columns: 1fr 1fr 1fr 1fr; gap: 8px 10px; }
    
    .field-row { display: flex; align-items: baseline; justify-content: space-between; border-bottom: 1px dashed #f1f5f9; padding-bottom: 3px; }
    .field-label { font-weight: 700; color: #475569; }
    .field-value { font-weight: 800; color: #0f172a; }
    
    .fin-table {
      width: 100%;
      border-collapse: collapse;
      margin: 4px 0;
    }
    .fin-table th, .fin-table td {
      border: 1px solid #cbd5e1;
      padding: 7px 10px;
      text-align: center;
      font-size: 9pt;
    }
    .fin-table th {
      background: #f8fafc;
      font-weight: 800;
      color: #0f172a;
    }
    
    .notes-box {
      background: #fffbeb;
      border: 1px solid #fde68a;
      border-radius: 6px;
      padding: 8px 12px;
      font-size: 8.5pt;
      color: #92400e;
      margin-bottom: 12px;
    }
    
    .terms-box {
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 8px 12px;
      font-size: 8pt;
      color: #475569;
      background: #fafafa;
      line-height: 1.5;
      margin-bottom: 14px;
    }
    
    .signatures-row {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      margin-top: 20px;
      padding: 0 10px;
      text-align: center;
    }
    .sig-col { width: 28%; }
    .sig-title { font-weight: 800; font-size: 9pt; color: #1e293b; margin-bottom: 40px; }
    .sig-line { border-top: 1px solid #475569; padding-top: 4px; font-weight: 700; font-size: 8.5pt; color: #334155; }
    .stamp-box {
      border: 2px dashed #94a3b8;
      border-radius: 8px;
      height: 65px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 800;
      color: #64748b;
      font-size: 8.5pt;
    }
    
    .footer-bar {
      margin-top: 14px;
      border-top: 1px solid #e2e8f0;
      padding-top: 8px;
      font-size: 8pt;
      color: #64748b;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
  </style>
</head>
<body>
  <div class="voucher-container">
    <!-- Header -->
    <div class="header-box">
      <div class="header-right">
        <div class="biz-name">${bizName}</div>
        <div class="biz-sub">${subtitle}</div>
        ${headerRight.map((i) => `<div><strong>${i.label}:</strong> ${i.value}</div>`).join('')}
      </div>
      <div class="header-center">
        ${logo}
      </div>
      <div class="header-left">
        <div style="font-weight:900; font-size:11pt; color:${accentColor}; margin-bottom:4px;">
          ${T.voucherNo}: <span dir="ltr">${appNum}</span>
        </div>
        <div><strong>${T.issueDate}:</strong> ${visa.application_date || new Date().toISOString().slice(0, 10)}</div>
        <div><strong>${T.responsible}:</strong> ${visa.responsible_employee || T.defaultDept}</div>
        <div><strong>${T.paymentMethodLabel}:</strong> <span style="font-weight:bold; color:#0f172a;">${getPaymentLabel(visa.payment_method)}</span></div>
      </div>
    </div>

    <!-- Title Banner -->
    <div class="doc-banner">
      <span>${title}</span>
      <span style="font-size:10pt; font-weight:700; background:rgba(255,255,255,0.2); padding:2px 10px; border-radius:4px;">
        ${T.statusPrefix}: ${getStatusLabel(visa.status)}
      </span>
    </div>

    <!-- Section 1: Customer & Passenger Info -->
    <div class="section-box">
      <div class="section-header">
        <span>${T.sec1}</span>
        <span style="font-weight:normal; font-size:8.5pt;">${T.sec1Sub}</span>
      </div>
      <div class="section-body">
        <div class="grid-2">
          <div class="field-row">
            <span class="field-label">${T.custName}:</span>
            <span class="field-value">${visa.customer_name || T.custDefault}</span>
          </div>
          <div class="field-row">
            <span class="field-label">${T.custPhone}:</span>
            <span class="field-value" dir="ltr">${visa.customer_phone || visa.phone || '---'}</span>
          </div>
          <div class="field-row">
            <span class="field-label">${T.paxAr}:</span>
            <span class="field-value">${visa.passenger_name_ar || visa.passenger_name || visa.customer_name || '---'}</span>
          </div>
          <div class="field-row">
            <span class="field-label">${T.paxEn}:</span>
            <span class="field-value" dir="ltr">${visa.passenger_name_en || '---'}</span>
          </div>
          <div class="field-row">
            <span class="field-label">${T.passNo}:</span>
            <span class="field-value" dir="ltr" style="letter-spacing:1px; color:#1e3a8a;">${visa.passport_number || '---'}</span>
          </div>
          <div class="field-row">
            <span class="field-label">${T.nat}:</span>
            <span class="field-value">${visa.passenger_nationality || visa.nationality || T.natDefault}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- Section 2: Visa Specifications -->
    <div class="section-box">
      <div class="section-header">
        <span>${T.sec2}</span>
        <span style="font-weight:normal; font-size:8.5pt;">${T.sec2Sub}</span>
      </div>
      <div class="section-body">
        <div class="grid-3">
          <div class="field-row">
            <span class="field-label">${T.visaType}:</span>
            <span class="field-value" style="color:#047857;">${visa.visa_type || '---'}</span>
          </div>
          <div class="field-row">
            <span class="field-label">${T.destCountry}:</span>
            <span class="field-value">${visa.country || '---'}</span>
          </div>
          <div class="field-row">
            <span class="field-label">${T.stayDuration}:</span>
            <span class="field-value">${visa.duration_days ? `${visa.duration_days} ${T.daysSuffix}` : `30 ${T.daysSuffix}`}</span>
          </div>
          <div class="field-row">
            <span class="field-label">${T.appDate}:</span>
            <span class="field-value" dir="ltr">${visa.application_date || '---'}</span>
          </div>
          <div class="field-row">
            <span class="field-label">${T.expTravel}:</span>
            <span class="field-value" dir="ltr">${visa.expected_travel_date || '---'}</span>
          </div>
          <div class="field-row">
            <span class="field-label">${T.officeLabel}:</span>
            <span class="field-value">${visa.supplier_office_name || visa.supplier_agent || T.officeDefault}</span>
          </div>
          ${visa.issued_visa_number ? `
          <div class="field-row" style="grid-column: span 2;">
            <span class="field-label">${T.issuedNo}:</span>
            <span class="field-value" style="color:#047857;" dir="ltr">${visa.issued_visa_number}</span>
          </div>` : ''}
          ${visa.border_number ? `
          <div class="field-row">
            <span class="field-label">${T.borderNo}:</span>
            <span class="field-value" dir="ltr">${visa.border_number}</span>
          </div>` : ''}
        </div>
      </div>
    </div>

    <!-- Section 3: Financial & Payment Info -->
    <div class="section-box">
      <div class="section-header">
        <span>${T.sec3}</span>
        <span style="font-weight:bold; color:${visa.payment_method === 'credit' ? '#b45309' : '#047857'};">
          ${getPaymentLabel(visa.payment_method)}
        </span>
      </div>
      <div class="section-body">
        <table class="fin-table">
          <thead>
            <tr>
              <th>${T.thDesc}</th>
              <th>${T.thTotal}</th>
              <th>${T.thMethod}</th>
              <th>${T.thPaid}</th>
              <th>${T.thRem}</th>
              <th>${T.thCurr}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style="text-align:${isRtl ? "right" : "left"}; font-weight:700;">
                ${visa.customer_statement || `${visa.visa_type || 'Visa'} - ${visa.country || ''} (${visa.passenger_name_en || visa.passenger_name_ar || visa.customer_name || ''})`}
              </td>
              <td style="font-weight:900; font-size:10pt;">${sellPrice.toLocaleString()}</td>
              <td style="font-weight:800; color:#1e293b;">${getPaymentLabel(visa.payment_method)}</td>
              <td style="font-weight:800; color:#047857;">${paid.toLocaleString()}</td>
              <td style="font-weight:800; color:${rem > 0 ? '#b91c1c' : '#047857'};">${rem.toLocaleString()}</td>
              <td style="font-weight:800;">${curr}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Section 4: Missing Docs and Notes -->
    ${(visa.missing_docs || visa.notes) ? `
    <div class="notes-box">
      ${visa.missing_docs ? `<div><strong>${T.missingDocs}:</strong> ${visa.missing_docs}</div>` : ''}
      ${visa.notes ? `<div><strong>${T.notesLabel}:</strong> ${visa.notes}</div>` : ''}
    </div>` : ''}

    <!-- Section 5: Terms -->
    <div class="terms-box">
      <strong>${T.termsTitle}</strong>
      <ul>
        <li>${T.term1}</li>
        <li>${T.term2}</li>
        <li>${T.term3}</li>
      </ul>
    </div>

    <!-- Signatures -->
    <div class="signatures-row">
      <div class="sig-col">
        <div class="sig-title">${T.sigClient}</div>
        <div class="sig-line">${T.sigName}</div>
      </div>
      <div class="sig-col">
        <div class="stamp-box">
          ${T.stampText}
        </div>
      </div>
      <div class="sig-col">
        <div class="sig-title">${T.sigAdmin}</div>
        <div class="sig-line">${visa.responsible_employee || T.sigAccountant}</div>
      </div>
    </div>

    <!-- Footer -->
    <div class="footer-bar">
      <div>${T.footerSystem}</div>
      <div>${T.printedAt}: ${new Date().toLocaleString(resolvedLang === 'ar' ? 'ar-SA' : resolvedLang === 'tr' ? 'tr-TR' : resolvedLang === 'zh' ? 'zh-CN' : resolvedLang === 'hi' ? 'hi-IN' : 'en-US')}</div>
      <div>${T.pageOf}</div>
    </div>
  </div>
</body>
</html>`;
}



export function generateFinancialA4Html({ type, startDate, endDate }: any) {
  const isPL = type === 'pl';
  const title = isPL ? "قائمة الأرباح والخسائر" : "الميزانية العمومية";
  
  const fromDate = startDate ? new Date(startDate).toLocaleDateString('en-GB') : "01/01/2026";
  const toDate = endDate ? new Date(endDate).toLocaleDateString('en-GB') : new Date().toLocaleDateString('en-GB');

  let rowsHtml = '';
  if (isPL) {
    rowsHtml = `
      <tr style="background-color: #f1f5f9; font-weight: bold;"><td colspan="2" style="border: 1px solid #000; padding: 5px; text-align: right;">الإيرادات</td></tr>
      <tr><td style="border: 1px solid #000; padding: 5px; text-align: right;">إيرادات مبيعات البضائع</td><td style="border: 1px solid #000; padding: 5px;" dir="ltr">2,026,000.00</td></tr>
      <tr><td style="border: 1px solid #000; padding: 5px; text-align: right;">إيرادات الخدمات والحجوزات</td><td style="border: 1px solid #000; padding: 5px;" dir="ltr">850,500.00</td></tr>
      <tr style="font-weight: bold;"><td style="border: 1px solid #000; padding: 5px; text-align: left;">إجمالي الإيرادات</td><td style="border: 1px solid #000; padding: 5px;" dir="ltr">2,876,500.00</td></tr>
      
      <tr style="background-color: #f1f5f9; font-weight: bold;"><td colspan="2" style="border: 1px solid #000; padding: 5px; text-align: right;">المصروفات</td></tr>
      <tr><td style="border: 1px solid #000; padding: 5px; text-align: right;">تكلفة البضاعة المباعة</td><td style="border: 1px solid #000; padding: 5px;" dir="ltr">1,200,000.00</td></tr>
      <tr><td style="border: 1px solid #000; padding: 5px; text-align: right;">مصروفات عمومية وإدارية</td><td style="border: 1px solid #000; padding: 5px;" dir="ltr">450,000.00</td></tr>
      <tr><td style="border: 1px solid #000; padding: 5px; text-align: right;">مصروفات رواتب وأجور</td><td style="border: 1px solid #000; padding: 5px;" dir="ltr">280,000.00</td></tr>
      <tr style="font-weight: bold;"><td style="border: 1px solid #000; padding: 5px; text-align: left;">إجمالي المصروفات</td><td style="border: 1px solid #000; padding: 5px;" dir="ltr">1,930,000.00</td></tr>
      
      <tr style="background-color: #cffafe; font-weight: bold; font-size: 16px;"><td style="border: 1px solid #000; padding: 5px; text-align: left;">صافي الربح / (الخسارة)</td><td style="border: 1px solid #000; padding: 5px; color: #16a34a;" dir="ltr">946,500.00</td></tr>
    `;
  } else {
    rowsHtml = `
      <tr style="background-color: #f1f5f9; font-weight: bold;"><td colspan="2" style="border: 1px solid #000; padding: 5px; text-align: right;">الأصول</td></tr>
      <tr><td style="border: 1px solid #000; padding: 5px; text-align: right;">الأصول المتداولة (النقدية والبنوك)</td><td style="border: 1px solid #000; padding: 5px;" dir="ltr">3,450,000.00</td></tr>
      <tr><td style="border: 1px solid #000; padding: 5px; text-align: right;">الذمم المدينة (العملاء)</td><td style="border: 1px solid #000; padding: 5px;" dir="ltr">1,250,000.00</td></tr>
      <tr><td style="border: 1px solid #000; padding: 5px; text-align: right;">الأصول الثابتة (صافي)</td><td style="border: 1px solid #000; padding: 5px;" dir="ltr">2,800,000.00</td></tr>
      <tr style="font-weight: bold;"><td style="border: 1px solid #000; padding: 5px; text-align: left;">إجمالي الأصول</td><td style="border: 1px solid #000; padding: 5px;" dir="ltr">7,500,000.00</td></tr>
      
      <tr style="background-color: #f1f5f9; font-weight: bold;"><td colspan="2" style="border: 1px solid #000; padding: 5px; text-align: right;">الخصوم وحقوق الملكية</td></tr>
      <tr><td style="border: 1px solid #000; padding: 5px; text-align: right;">الذمم الدائنة (الموردين)</td><td style="border: 1px solid #000; padding: 5px;" dir="ltr">2,100,000.00</td></tr>
      <tr><td style="border: 1px solid #000; padding: 5px; text-align: right;">أرصدة دائنة أخرى</td><td style="border: 1px solid #000; padding: 5px;" dir="ltr">453,500.00</td></tr>
      <tr><td style="border: 1px solid #000; padding: 5px; text-align: right;">رأس المال</td><td style="border: 1px solid #000; padding: 5px;" dir="ltr">4,000,000.00</td></tr>
      <tr><td style="border: 1px solid #000; padding: 5px; text-align: right;">أرباح مرحلة (صافي ربح الفترة)</td><td style="border: 1px solid #000; padding: 5px;" dir="ltr">946,500.00</td></tr>
      <tr style="font-weight: bold;"><td style="border: 1px solid #000; padding: 5px; text-align: left;">إجمالي الخصوم وحقوق الملكية</td><td style="border: 1px solid #000; padding: 5px;" dir="ltr">7,500,000.00</td></tr>
    `;
  }

  return `
  <div style="font-family: 'Tajawal', sans-serif; max-width: 100%; margin: 0 auto;">
    <h2 style="text-align: center; font-size: 24px; font-weight: bold; margin-bottom: 20px;">${title}</h2>
    
    <div style="display: flex; justify-content: space-between; align-items: flex-end; margin-bottom: 20px; font-size: 14px; font-weight: bold;">
      <div>ص 1</div>
      <div>من تاريخ ${fromDate} &nbsp;&nbsp;&nbsp; الى تاريخ ${toDate}</div>
      <div></div>
    </div>

    <table style="width: 100%; border: 2px solid #000; border-collapse: collapse; text-align: center; font-size: 14px;">
      <thead>
        <tr style="background-color: ${isPL ? '#dcfce7' : '#e0e7ff'};">
          <th style="border: 1px solid #000; padding: 10px; width: 70%;">البيان</th>
          <th style="border: 1px solid #000; padding: 10px; width: 30%;">القيمة (ريال)</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>

    <div style="margin-top: 50px; position: relative;">
      <div style="position: absolute; left: 10px; top: 0px; font-weight: bold; text-align: center;">
        المحاسب<br/>
        التوقيع
      </div>
      <div style="position: absolute; right: 10px; top: 0px; font-weight: bold; text-align: center;">
        المدير المالي<br/>
        التوقيع
      </div>
    </div>
  </div>
  `;
}

export function generateTrialBalanceA4Html({ accounts, startDate, endDate }: any) {
  const fromDate = startDate ? new Date(startDate).toLocaleDateString('en-GB') : "01/01/2026";
  const toDate = endDate ? new Date(endDate).toLocaleDateString('en-GB') : new Date().toLocaleDateString('en-GB');

  let totalOpenDebit = 0; let totalOpenCredit = 0;
  let totalPeriodDebit = 0; let totalPeriodCredit = 0;
  let totalEndDebit = 0; let totalEndCredit = 0;

  const rowsHtml = accounts.map((acc:any, idx: number) => {
    const obd = Number(acc.opening_debit || 0);
    const obc = Number(acc.opening_credit || 0);
    const pd = Number(acc.period_debit || (acc.balance > 0 ? acc.balance : 0));
    const pc = Number(acc.period_credit || (acc.balance < 0 ? Math.abs(acc.balance) : 0));
    const ed = obd + pd;
    const ec = obc + pc;
    
    totalOpenDebit += obd; totalOpenCredit += obc;
    totalPeriodDebit += pd; totalPeriodCredit += pc;
    totalEndDebit += ed; totalEndCredit += ec;

    return `
      <tr>
        <td style="border: 1px solid #000; padding: 5px;" dir="ltr">${Number(ec).toLocaleString(undefined, {minimumFractionDigits:2})}</td>
        <td style="border: 1px solid #000; padding: 5px;" dir="ltr">${Number(ed).toLocaleString(undefined, {minimumFractionDigits:2})}</td>
        <td style="border: 1px solid #000; padding: 5px;" dir="ltr">${Number(pc).toLocaleString(undefined, {minimumFractionDigits:2})}</td>
        <td style="border: 1px solid #000; padding: 5px;" dir="ltr">${Number(pd).toLocaleString(undefined, {minimumFractionDigits:2})}</td>
        <td style="border: 1px solid #000; padding: 5px;" dir="ltr">${Number(obc).toLocaleString(undefined, {minimumFractionDigits:2})}</td>
        <td style="border: 1px solid #000; padding: 5px;" dir="ltr">${Number(obd).toLocaleString(undefined, {minimumFractionDigits:2})}</td>
        <td style="border: 1px solid #000; padding: 5px; text-align: right;">${acc.name}</td>
        <td style="border: 1px solid #000; padding: 5px; text-align: right;">${acc.code || acc.id || '-'}</td>
      </tr>
    `;
  }).join('');

  return `
  <div style="font-family: 'Tajawal', sans-serif; max-width: 100%; margin: 0 auto;">
    <h2 style="text-align: center; font-size: 24px; font-weight: bold; margin-bottom: 20px;">ميزان المراجعة</h2>
    
    <div style="display: flex; justify-content: space-between; align-items: flex-end; margin-bottom: 20px; font-size: 14px; font-weight: bold;">
      <div>ص 1</div>
      <div>من تاريخ ${fromDate} &nbsp;&nbsp;&nbsp; الى تاريخ ${toDate}</div>
      <div></div>
    </div>

    <table style="width: 100%; border: 2px solid #000; border-collapse: collapse; text-align: center; font-size: 13px;">
      <thead>
        <tr style="background-color: #fed7aa;">
          <th style="border: 1px solid #000; padding: 5px;" colspan="2">الرصيد</th>
          <th style="border: 1px solid #000; padding: 5px;" colspan="2">الرصيد خلال الفترة</th>
          <th style="border: 1px solid #000; padding: 5px;" colspan="2">الرصيد الافتتاحي</th>
          <th style="border: 1px solid #000; padding: 5px;" rowspan="2">اسم الحساب</th>
          <th style="border: 1px solid #000; padding: 5px;" rowspan="2">رقم الحساب</th>
        </tr>
        <tr style="background-color: #fed7aa;">
          <th style="border: 1px solid #000; padding: 5px;">دائن</th>
          <th style="border: 1px solid #000; padding: 5px;">مدين</th>
          <th style="border: 1px solid #000; padding: 5px;">دائن</th>
          <th style="border: 1px solid #000; padding: 5px;">مدين</th>
          <th style="border: 1px solid #000; padding: 5px;">دائن</th>
          <th style="border: 1px solid #000; padding: 5px;">مدين</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
        <tr style="background-color: #fed7aa; font-weight: bold;">
          <td style="border: 1px solid #000; padding: 5px;" dir="ltr">${Number(totalEndCredit).toLocaleString()}</td>
          <td style="border: 1px solid #000; padding: 5px;" dir="ltr">${Number(totalEndDebit).toLocaleString()}</td>
          <td style="border: 1px solid #000; padding: 5px;" dir="ltr">${Number(totalPeriodCredit).toLocaleString()}</td>
          <td style="border: 1px solid #000; padding: 5px;" dir="ltr">${Number(totalPeriodDebit).toLocaleString()}</td>
          <td style="border: 1px solid #000; padding: 5px;" dir="ltr">${Number(totalOpenCredit).toLocaleString()}</td>
          <td style="border: 1px solid #000; padding: 5px;" dir="ltr">${Number(totalOpenDebit).toLocaleString()}</td>
          <td style="border: 1px solid #000; padding: 5px; text-align: center;" colspan="2">إجماليات</td>
        </tr>
      </tbody>
    </table>
    
    <div style="font-size: 14px; margin-top: 5px; text-align: right;">0</div>

    <div style="margin-top: 50px; position: relative;">
      <div style="position: absolute; left: 10px; top: 0px; font-weight: bold; text-align: center;">
        المختص<br/>
        التوقيع
      </div>
    </div>
  </div>
  `;
}


export function generateVoucherA4Html(params: {
  type: "receipt" | "payment";
  voucherNumber?: string | number;
  date?: string;
  safeName?: string;
  partyName?: string;
  amount?: number | string;
  amountWords?: string;
  currency?: string;
  notes?: string;
  referenceNo?: string | number;
  detailsNote?: string;
}) {
  const {
    type,
    voucherNumber = "1",
    date,
    safeName = "صندوق رئيسي",
    partyName = "",
    amount = 0,
    amountWords = "",
    currency = "SAR",
    notes = "",
    referenceNo = "1",
    detailsNote = "",
  } = params;

  const isReceipt = type === "receipt";
  const title = isReceipt ? "سند قبض" : "سند صرف";
  const partyLabel = isReceipt ? "اسم المستفيد" : "اسم المستلم";

  let currSymbol = "ر.س";
  if (currency === "YER" || currency.includes("يمني") || currency === "ر.ي") {
    currSymbol = "ر.ي";
  } else if (currency === "USD" || currency.includes("دولار") || currency === "$") {
    currSymbol = "$";
  }

  const numAmount = Number(amount) || 0;
  const formattedAmount = numAmount.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  
  let formattedDate = "13/08/2026";
  if (date) {
    if (date.includes("-")) {
      const parts = date.split("-");
      if (parts.length === 3) {
        formattedDate = `${parts[2]}/${parts[1]}/${parts[0]}`;
      } else {
        formattedDate = new Date(date).toLocaleDateString('en-GB');
      }
    } else {
      formattedDate = date;
    }
  }

  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8">
  <title>${title}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Tajawal:wght@400;500;700;800;900&display=swap');
    @page { size: A4 portrait; margin: 15mm; }
    * { box-sizing: border-box; }
    body {
      font-family: 'Tajawal', 'Cairo', 'Segoe UI', Tahoma, sans-serif;
      color: #000;
      margin: 0;
      padding: 10px;
      font-size: 15px;
      background: #fff;
    }
    .voucher-container {
      width: 100%;
      max-width: 190mm;
      margin: 0 auto;
    }
    .main-title {
      text-align: center;
      font-size: 26px;
      font-weight: 900;
      margin-bottom: 2px;
    }
    .safe-subtitle {
      text-align: center;
      font-size: 16px;
      font-weight: bold;
      margin-bottom: 25px;
    }
    .header-content {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      margin-bottom: 12px;
    }
    .left-box {
      border: 1.5px solid #000;
      padding: 6px 12px;
      min-width: 180px;
      font-weight: bold;
      font-size: 15px;
      background: #fff;
    }
    .left-box-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 4px;
    }
    .right-info {
      font-size: 15px;
      font-weight: bold;
      line-height: 1.9;
    }
    .info-row {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .info-label {
      min-width: 100px;
    }
    .double-divider {
      border: none;
      border-top: 1.5px solid #000;
      border-bottom: 1.5px solid #000;
      height: 4px;
      margin: 16px 0 10px 0;
    }
    .table-section-title {
      font-size: 15px;
      font-weight: bold;
      margin-bottom: 6px;
      text-align: right;
    }
    .voucher-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 30px;
      text-align: center;
      font-size: 14px;
    }
    .voucher-table th, .voucher-table td {
      border: 1px solid #000;
      padding: 6px 8px;
      font-weight: bold;
    }
    .voucher-table th {
      background-color: #c7d2fe;
    }
    .voucher-table td.text-right {
      text-align: right;
    }
    .signatures-section {
      display: flex;
      justify-content: flex-end;
      margin-top: 40px;
      padding-left: 20px;
    }
    .sig-box {
      text-align: center;
      font-weight: bold;
      font-size: 15px;
      line-height: 1.8;
    }
  </style>
</head>
<body>
  <div class="voucher-container">
    <div class="main-title">${title}</div>
    <div class="safe-subtitle">${safeName}</div>

    <div class="header-content">
      <div class="right-info">
        <div class="info-row"><span class="info-label">رقم السند :</span> <span>${voucherNumber}</span></div>
        <div class="info-row"><span class="info-label">تاريخ السند :</span> <span>${formattedDate}</span></div>
        <div class="info-row"><span class="info-label">${partyLabel} :</span> <span>${partyName}</span></div>
        <div class="info-row"><span class="info-label">مبلغ وقدره :</span> <span>${amountWords}</span></div>
        <div class="info-row"><span class="info-label">البيان :</span> <span>${notes}</span></div>
      </div>

      <div class="left-box">
        <div class="left-box-row">
          <span>مبلغ السند :</span>
          <span dir="ltr">${currSymbol} (${formattedAmount})</span>
        </div>
        <div class="left-box-row">
          <span>رقم المرجع :</span>
          <span>${referenceNo}</span>
        </div>
      </div>
    </div>

    <div class="double-divider"></div>
    <div class="table-section-title">خاص بالحسابات</div>

    <table class="voucher-table">
      <thead>
        <tr>
          <th style="width: 50px;">م</th>
          <th style="width: 140px;">المبلغ</th>
          <th style="width: 260px;">اسم الحساب</th>
          <th>البيان</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>1</td>
          <td dir="ltr">${formattedAmount}</td>
          <td class="text-right">${partyName}</td>
          <td class="text-right">${detailsNote || notes}</td>
        </tr>
        <tr>
          <td colspan="2" dir="ltr" style="font-size: 15px;">${formattedAmount}</td>
          <td colspan="2" style="text-align: center;">اجمالي المبلغ</td>
        </tr>
      </tbody>
    </table>

    <div class="signatures-section">
      <div class="sig-box">
        المختص<br/>
        التوقيع
      </div>
    </div>
  </div>
</body>
</html>`;
}

export function generateJournalVoucherA4Html(params: {
  voucherNumber?: string | number;
  date?: string;
  docType?: string;
  userName?: string;
  description?: string;
  currency?: string;
  referenceNo?: string | number;
  lines?: Array<{
    account_code?: string;
    account_name?: string;
    analytical?: string;
    description?: string;
    cost_center?: string;
    currency?: string;
    debit?: number | string;
    credit?: number | string;
  }>;
  agencyName?: string;
  agencyAddress?: string;
}) {
  const {
    voucherNumber = "—",
    date = "",
    docType = "قيد يومية",
    userName = "",
    description = "",
    currency = "SAR",
    referenceNo = "—",
    lines = [],
    agencyName = "OmniFly Pro",
    agencyAddress = "",
  } = params;

  let formattedDate = new Date().toLocaleDateString('en-GB');
  if (date) {
    if (date.includes("-")) {
      const parts = date.split("-");
      if (parts.length === 3) {
        formattedDate = `${parts[2]}/${parts[1]}/${parts[0]}`;
      } else {
        formattedDate = new Date(date).toLocaleDateString('en-GB');
      }
    } else {
      formattedDate = date;
    }
  }

  let currName = currency;
  let currSymbol = "ر.س";
  if (currency === "YER" || currency.includes("يمني") || currency === "ر.ي") {
    currName = "ريال يمني";
    currSymbol = "ر.ي";
  } else if (currency === "USD" || currency.includes("دولار") || currency === "$") {
    currName = "دولار أمريكي";
    currSymbol = "$";
  } else if (currency === "SAR" || currency.includes("سعودي") || currency === "ر.س") {
    currName = "ريال سعودي";
    currSymbol = "ر.س";
  }

  const sampleLines = lines && lines.length > 0 ? lines : [];

  let totalDebit = 0;
  let totalCredit = 0;

  sampleLines.forEach(l => {
    totalDebit += Number(l.debit || 0);
    totalCredit += Number(l.credit || 0);
  });

  const fmt = (num: number) => {
    if (!num || num === 0) return "";
    return num.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  };

  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8">
  <title>سند قيد يومية - ${voucherNumber}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Tajawal:wght@400;500;700;800;900&display=swap');
    @page { size: A4 portrait; margin: 12mm 15mm; }
    * { box-sizing: border-box; }
    body {
      font-family: 'Tajawal', 'Cairo', 'Segoe UI', Tahoma, sans-serif;
      color: #000;
      margin: 0;
      padding: 5px;
      font-size: 13.5px;
      background: #fff;
      direction: rtl;
    }
    .sheet-container {
      width: 100%;
      max-width: 195mm;
      margin: 0 auto;
    }
    .top-double-bar {
      border-top: 1.5px solid #000;
      border-bottom: 1.5px solid #000;
      height: 3px;
      margin-bottom: 6px;
    }
    .top-header-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 8px;
    }
    .page-indicator {
      font-size: 14px;
      font-weight: bold;
    }
    .main-sheet-title {
      font-size: 22px;
      font-weight: 900;
      text-align: center;
      flex: 1;
    }
    .header-metadata-grid {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      margin-bottom: 12px;
      gap: 15px;
    }
    .right-metadata-box {
      flex: 1;
      max-width: 58%;
    }
    .bordered-doc-table {
      width: 100%;
      border-collapse: collapse;
      border: 1.5px solid #000;
      margin-bottom: 6px;
      background: #fff;
    }
    .bordered-doc-table td {
      border: 1px solid #000;
      padding: 4px 8px;
      font-weight: bold;
      font-size: 13px;
    }
    .doc-type-label {
      width: 90px;
      background: #f8fafc;
      text-align: center;
    }
    .doc-type-val {
      font-weight: 800;
    }
    .doc-no-label {
      width: 70px;
      background: #f8fafc;
      text-align: center;
    }
    .doc-no-val {
      width: 50px;
      text-align: center;
      font-family: monospace;
      font-size: 14px;
    }
    .doc-date-label {
      width: 80px;
      background: #f8fafc;
      text-align: center;
    }
    .doc-date-val {
      font-family: monospace;
      font-size: 13px;
      text-align: center;
    }
    .statement-row {
      display: flex;
      align-items: flex-start;
      font-size: 13.5px;
      font-weight: bold;
      margin-top: 4px;
      gap: 10px;
    }
    .statement-label {
      min-width: 45px;
      color: #000;
    }
    .statement-val {
      color: #000;
      line-height: 1.4;
    }
    .left-metadata-info {
      min-width: 35%;
      font-size: 13.5px;
      font-weight: bold;
      line-height: 2.2;
      text-align: right;
    }
    .left-info-row {
      display: flex;
      justify-content: flex-start;
      align-items: center;
      gap: 15px;
    }
    .left-info-label {
      min-width: 80px;
    }
    .left-info-val {
      font-family: inherit;
    }
    .jv-table {
      width: 100%;
      border-collapse: collapse;
      border: 1.5px solid #000;
      margin-top: 4px;
      margin-bottom: 25px;
      font-size: 12px;
    }
    .jv-table th {
      background-color: #c7d2fe;
      border: 1px solid #000;
      padding: 5px 4px;
      font-weight: 900;
      text-align: center;
      font-size: 12.5px;
    }
    .jv-table td {
      border: 1px solid #000;
      padding: 4px 6px;
      font-weight: bold;
      vertical-align: middle;
    }
    .jv-table td.col-idx {
      text-align: center;
      width: 32px;
    }
    .jv-table td.col-code {
      text-align: center;
      font-family: monospace;
      font-size: 12px;
      width: 85px;
    }
    .jv-table td.col-ana {
      text-align: center;
      width: 55px;
    }
    .jv-table td.col-name {
      text-align: right;
      width: 170px;
    }
    .jv-table td.col-desc {
      text-align: right;
    }
    .jv-table td.col-cc {
      text-align: center;
      width: 70px;
    }
    .jv-table td.col-curr {
      text-align: center;
      width: 50px;
    }
    .jv-table td.col-num {
      text-align: center;
      font-family: monospace;
      font-size: 13px;
      width: 75px;
    }
    .totals-row td {
      border: 1px solid #000;
      padding: 5px 6px;
      font-weight: 900;
    }
    .totals-label {
      text-align: center;
      font-size: 13px;
      font-weight: 900;
    }
    .footer-flex-section {
      display: flex;
      justify-content: space-between;
      align-items: flex-end;
      margin-top: 30px;
      padding: 0 10px;
    }
    .agency-box-footer {
      border: 1.5px solid #000;
      padding: 6px 12px;
      font-weight: bold;
      font-size: 12.5px;
      line-height: 1.6;
      text-align: right;
      background: #fff;
    }
    .doc-bottom-tag {
      font-size: 13px;
      font-weight: bold;
      margin-top: 6px;
      text-align: right;
    }
    .signatures-box {
      text-align: center;
      font-weight: bold;
      font-size: 14px;
      line-height: 2.2;
      min-width: 120px;
    }
  </style>
</head>
<body>
  <div class="sheet-container">
    <!-- Top Double Line -->
    <div class="top-double-bar"></div>

    <!-- Header Row -->
    <div class="top-header-row">
      <div style="width: 50px;"></div>
      <div class="main-sheet-title">سند قيد يومية</div>
      <div class="page-indicator">ص 1</div>
    </div>

    <!-- Metadata Section -->
    <div class="header-metadata-grid">
      <!-- Right Box -->
      <div class="right-metadata-box">
        <table class="bordered-doc-table">
          <tr>
            <td class="doc-type-label">نوع الوثيقة</td>
            <td colspan="3" class="doc-type-val">${userName || docType}</td>
          </tr>
          <tr>
            <td class="doc-no-label">رقم السند</td>
            <td class="doc-no-val">${voucherNumber}</td>
            <td class="doc-date-label">تاريخ السند</td>
            <td class="doc-date-val">${formattedDate}</td>
          </tr>
        </table>

        <div class="statement-row">
          <span class="statement-label">البيان</span>
          <span class="statement-val">${description}</span>
        </div>
      </div>

      <!-- Left Info -->
      <div class="left-metadata-info">
        <div class="left-info-row">
          <span class="left-info-label">عملة القيد</span>
          <span class="left-info-val">${currName}</span>
        </div>
        <div class="left-info-row">
          <span class="left-info-label">رقم المرجع</span>
          <span class="left-info-val">${referenceNo || "—"}</span>
        </div>
      </div>
    </div>

    <!-- Table of Entries Matching Image 22 -->
    <table class="jv-table">
      <thead>
        <tr>
          <th style="width: 32px;">م</th>
          <th style="width: 85px;">رقم الحساب</th>
          <th style="width: 55px;">تحليلي</th>
          <th style="width: 170px;">اسم الحساب</th>
          <th>البيان</th>
          <th style="width: 70px;">مركز التكلفة</th>
          <th style="width: 50px;">العملة</th>
          <th style="width: 75px;">مدين</th>
          <th style="width: 75px;">دائن</th>
        </tr>
      </thead>
      <tbody>
        ${sampleLines.map((line, idx) => `
          <tr>
            <td class="col-idx">${idx + 1}</td>
            <td class="col-code">${line.account_code || ""}</td>
            <td class="col-ana">${line.analytical || ""}</td>
            <td class="col-name">${line.account_name || ""}</td>
            <td class="col-desc">${line.description || description || ""}</td>
            <td class="col-cc">${line.cost_center || ""}</td>
            <td class="col-curr">${line.currency || currSymbol}</td>
            <td class="col-num">${fmt(Number(line.debit || 0))}</td>
            <td class="col-num">${fmt(Number(line.credit || 0))}</td>
          </tr>
        `).join("")}

        <!-- Totals Row Matching Image 22 -->
        <tr class="totals-row">
          <td colspan="5" style="border: none; border-top: 1px solid #000;"></td>
          <td colspan="2" class="totals-label">اجماليات</td>
          <td class="col-num" style="background: #f8fafc; font-weight: 900;">${fmt(totalDebit)}</td>
          <td class="col-num" style="background: #f8fafc; font-weight: 900;">${fmt(totalCredit)}</td>
        </tr>
      </tbody>
    </table>

    <!-- Footer Signatures & Agency Box -->
    <div class="footer-flex-section">
      <!-- Right Signatures -->
      <div class="signatures-box">
        المختص<br/>
        التوقيع
      </div>

      <!-- Left Agency Box -->
      <div>
        <div class="agency-box-footer">
          <div>${agencyName}</div>
          <div style="font-size: 11px; margin-top: 2px;">${agencyAddress}</div>
        </div>
        <div class="doc-bottom-tag">سند قيد</div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

export function generateVisitorsStatusReportA4Html(
  passengers: any[],
  options?: {
    customerName?: string;
    reportDate?: string;
    companyName?: string;
    filterTitle?: string;
  }
): string {
  const customerName = options?.customerName || "—";
  const reportDate = options?.reportDate || new Date().toISOString().slice(0, 10).replace(/-/g, "/");
  const companyName = options?.companyName || "نظام إدارة المسافرين وتأشيرات العمرة";
  const reportTitle = options?.filterTitle || "تقرير حالة الزائرين";

  // Helper to calculate days spent
  const getDaysSpent = (travelDate: string | null | undefined): number => {
    if (!travelDate) return 0;
    const entryDate = new Date(travelDate);
    if (isNaN(entryDate.getTime())) return 0;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    entryDate.setHours(0, 0, 0, 0);
    const diffTime = today.getTime() - entryDate.getTime();
    return Math.max(0, Math.floor(diffTime / (1000 * 60 * 60 * 24)));
  };

  const sortedPassengers = [...passengers].sort((a, b) => {
    const daysSpentA = getDaysSpent(a.travel_date || a.entry_date);
    const daysSpentB = getDaysSpent(b.travel_date || b.entry_date);
    return daysSpentB - daysSpentA;
  });

  const rowsHtml = sortedPassengers.map((p, idx: number) => {
    const pName = p.name_ar || p.name_en || p.name || "---";
    const pPassport = p.passport_number || "---";
    const pType = p.visa_type || "تأشيرة عمره";
    const pDuration = p.program_duration_days || p.duration_days || 90;
    const pEntryDate = (p.travel_date || p.entry_date || "").replace(/-/g, "/");
    const pExitDate = (p.expected_exit_date || "").replace(/-/g, "/");
    const pDaysSpent = getDaysSpent(p.travel_date || p.entry_date);

    let pRemainingStr = "---";
    if (p.remaining_days !== null && p.remaining_days !== undefined && p.remaining_days !== "") {
      const rem = Number(p.remaining_days);
      if (rem < 0) {
        pRemainingStr = `${Math.abs(rem)}-`;
      } else {
        pRemainingStr = `${rem}`;
      }
    } else if (p.expected_exit_date) {
      const exitTime = new Date(p.expected_exit_date).getTime();
      if (!isNaN(exitTime)) {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const diff = Math.ceil((exitTime - today.getTime()) / (1000 * 60 * 60 * 24));
        pRemainingStr = diff < 0 ? `${Math.abs(diff)}-` : `${diff}`;
      }
    }

    let rowStyle = "";
    if (pDaysSpent >= 80) {
      rowStyle = 'style="background-color: #ffd2d2; font-weight: bold; color: #000000;"';
    } else if (pDaysSpent >= 70) {
      rowStyle = 'style="background-color: #ffff00; font-weight: bold; color: #000000;"';
    }

    return `
      <tr ${rowStyle}>
        <td class="col-name">${pName}</td>
        <td class="col-center font-mono font-bold">${pPassport}</td>
        <td class="col-center">${pType}</td>
        <td class="col-center font-bold">${pDuration}</td>
        <td class="col-center font-mono">${pEntryDate || "---"}</td>
        <td class="col-center font-bold">${pDaysSpent} يوم</td>
        <td class="col-center font-bold font-mono">${pRemainingStr}</td>
        <td class="col-center font-mono">${pExitDate || "---"}</td>
      </tr>
    `;
  }).join("");

  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8">
  <title>${reportTitle} - ${customerName}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&family=Tajawal:wght@400;500;700;800;900&display=swap');
    @page {
      size: A4 portrait;
      margin: 15mm 12mm 15mm 12mm;
    }
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }
    body {
      font-family: 'Tajawal', 'Cairo', -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #ffffff;
      color: #000000;
      direction: rtl;
      font-size: 13px;
      line-height: 1.4;
      padding: 8px;
    }
    .report-container {
      width: 100%;
      max-width: 820px;
      margin: 0 auto;
      background: #ffffff;
    }
    .report-header-box {
      text-align: center;
      margin-bottom: 22px;
      padding-top: 5px;
    }
    .report-main-title {
      font-size: 24px;
      font-weight: 900;
      color: #000000;
      margin-bottom: 8px;
      letter-spacing: 0;
    }
    .report-customer-line {
      font-size: 16px;
      font-weight: 700;
      color: #000000;
      margin-bottom: 4px;
    }
    .report-date-line {
      font-size: 15px;
      font-weight: 700;
      color: #000000;
      margin-bottom: 12px;
    }
    table.report-table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 4px;
      border: 1.5px solid #000000;
    }
    table.report-table th,
    table.report-table td {
      border: 1.5px solid #000000;
      padding: 7px 6px;
      color: #000000;
      vertical-align: middle;
    }
    table.report-table th {
      background-color: #ffffff;
      color: #000000;
      font-weight: 800;
      font-size: 12.5px;
      text-align: center;
      white-space: normal;
      line-height: 1.35;
    }
    table.report-table td {
      color: #000000;
      font-size: 12.5px;
      line-height: 1.3;
    }
    .col-name {
      text-align: right;
      font-weight: 800;
      font-size: 13px;
      width: 25%;
      padding-right: 10px !important;
    }
    .col-center {
      text-align: center;
    }
    .font-mono {
      font-family: inherit;
    }
    .font-bold {
      font-weight: 700;
    }
    .report-footer {
      margin-top: 25px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 11.5px;
      color: #334155;
      padding-top: 8px;
    }
    @media print {
      body {
        padding: 0;
      }
      .no-print {
        display: none !important;
      }
    }
  </style>
</head>
<body>
  <div class="report-container">
    <div class="report-header-box">
      <h1 class="report-main-title">${reportTitle}</h1>
      <div class="report-customer-line">العميل ${customerName}</div>
      <div class="report-date-line">التاريخ : ${reportDate}</div>
    </div>

    <table class="report-table">
      <thead>
        <tr>
          <th style="width: 25%;">اسم المعتمر</th>
          <th style="width: 12%;">رقم الجواز</th>
          <th style="width: 10%;">النوع</th>
          <th style="width: 9%;">مدة<br>السفر<br>(فترة<br>البرنامج)</th>
          <th style="width: 11%;">تاريخ<br>الدخول<br>(السفر)</th>
          <th style="width: 11%;">الأيام<br>المنقضية<br>داخل<br>مكة</th>
          <th style="width: 10%;">الأيام<br>المتبقية<br>على<br>الخروج</th>
          <th style="width: 12%;">تاريخ<br>الخروج<br>المتوقع</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml || `<tr><td colspan="8" style="text-align:center; padding: 25px; font-weight:bold;">لا توجد بيانات للعرض</td></tr>`}
      </tbody>
    </table>

    <div class="report-footer">
      <div>إجمالي المعتمرين في التقرير: <strong>${passengers.length}</strong></div>
      <div>نظام متابعة تأشيرات العمرة والرقابة - ${companyName}</div>
      <div>صفحة 1 من 1</div>
    </div>
  </div>
</body>
</html>`;
}

function escapeVisaHtml(value: any): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderSyncQrSvg(payload: string, sizePx: number = 78): string {
  try {
    const qr = QRCode.create(payload || "OMNIFLY-VISA", { errorCorrectionLevel: "M" });
    const count = qr.modules.size;
    let paths = "";
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.modules.get(r, c)) {
          paths += `M${c},${r}h1v1h-1z`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${count} ${count}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" style="display:block;background:#fff;"><path d="${paths}" fill="#0f172a"/></svg>`;
  } catch {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 21 21" width="${sizePx}" height="${sizePx}" style="display:block;border:1px solid #0f172a;background:#fff;"><rect x="2" y="2" width="5" height="5" fill="#0f172a"/><rect x="14" y="2" width="5" height="5" fill="#0f172a"/><rect x="2" y="14" width="5" height="5" fill="#0f172a"/></svg>`;
  }
}

function renderLinearBarcodeSvg(code: string, widthPx: number = 210, heightPx: number = 30): string {
  const clean = (code || "00000000").toUpperCase();
  const bars: Array<{ x: number; w: number; dark: boolean }> = [];
  let cursor = 0;
  // Start guard
  [2, 1, 1, 2, 1, 2].forEach((w, idx) => {
    bars.push({ x: cursor, w, dark: idx % 2 === 0 });
    cursor += w;
  });
  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charCodeAt(i);
    const pattern = [
      ((ch >> 0) & 1) + 1,
      ((ch >> 1) & 1) + 1,
      ((ch >> 2) & 1) + 1,
      ((ch >> 3) & 1) + 1,
      ((ch >> 4) & 1) + 1,
      ((ch >> 5) & 1) + 1,
    ];
    pattern.forEach((w, idx) => {
      bars.push({ x: cursor, w, dark: idx % 2 === 0 });
      cursor += w;
    });
  }
  // Stop guard
  [2, 1, 1, 1, 2, 2].forEach((w, idx) => {
    bars.push({ x: cursor, w, dark: idx % 2 === 0 });
    cursor += w;
  });
  const rects = bars
    .filter((b) => b.dark)
    .map((b) => `<rect x="${b.x}" y="0" width="${b.w}" height="${heightPx}" fill="#0f172a"/>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.max(cursor, 1)} ${heightPx}" width="${widthPx}" height="${heightPx}" preserveAspectRatio="none" style="display:block;">${rects}</svg>`;
}

function renderPurpleChevronStripSvg(): string {
  const chevrons = Array.from({ length: 28 })
    .map(
      (_, i) =>
        `<path d="M${i * 22 + 2},4 L${i * 22 + 7},13 L${i * 22 + 12},3 L${i * 22 + 16},3 L${i * 22 + 8},17 L${i * 22 + 5},17 L${i * 22},4 Z" fill="#8273a8" opacity="0.88"/>`
    )
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 616 20" width="100%" height="14" preserveAspectRatio="none" style="display:block;">${chevrons}</svg>`;
}

function renderSaudiEmblemSvg(color = "#15803d"): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="56" height="56" style="display:inline-block;vertical-align:middle;">
    <g fill="${color}">
      <!-- Palm crown fronds -->
      <path d="M50 10 C48 16 43 21 34 25 C41 24 47 21 50 17 C53 21 59 24 66 25 C57 21 52 16 50 10 Z"/>
      <path d="M50 19 C44 25 36 28 27 29 C35 29 43 27 48 22 C51 25 55 27 60 28 C67 29 73 29 73 29 C65 28 56 25 50 19 Z"/>
      <path d="M49 26 C41 32 30 36 21 35 C29 37 39 35 46 30 C49 33 52 34 54 35 C62 37 71 37 79 35 C70 36 60 32 52 26 Z"/>
      <path d="M48 33 C40 39 28 43 18 42 C27 45 38 42 46 37 C48 39 52 39 54 37 C62 42 73 45 82 42 C72 43 60 39 52 33 Z"/>
      <path d="M47 41 C41 46 31 50 22 51 C30 52 40 49 46 44 C48 46 52 46 54 44 C60 49 70 52 78 51 C69 50 59 46 53 41 Z"/>
      <!-- Palm trunk -->
      <path d="M48 52 C48 44 49 36 50 28 C51 36 52 44 52 52 Z"/>
      <!-- Crossed curved swords -->
      <path d="M18 82 L30 70 C40 60 58 53 74 51 C65 61 53 73 40 80 L28 86 L25 83 L18 82 Z"/>
      <path d="M82 82 L70 70 C60 60 42 53 26 51 C35 61 47 73 60 80 L72 86 L75 83 L82 82 Z"/>
      <!-- Sword Hilts -->
      <circle cx="17" cy="83" r="2.5"/>
      <circle cx="83" cy="83" r="2.5"/>
      <rect x="22" y="78" width="8" height="2" transform="rotate(45 26 79)"/>
      <rect x="70" y="78" width="8" height="2" transform="rotate(-45 74 79)"/>
    </g>
  </svg>`;
}

function renderKsaVisaLogoSvg(): string {
  return `<div class="ksa-visa-brand" dir="ltr">
    <div class="ksa-visa-crest">
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 44 44" width="38" height="38">
        <rect width="44" height="44" rx="8" fill="#15803d"/>
        <path d="M11 22 L19 30 L33 14" fill="none" stroke="#ffffff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="33" cy="31" r="2.5" fill="#eab308"/>
      </svg>
    </div>
    <div class="ksa-visa-titles">
      <div class="ksa-visa-main">KSA VISA</div>
      <div class="ksa-visa-ar" dir="rtl">التأشيرة السعودية</div>
    </div>
  </div>`;
}

export function generateIssuedVisaA4Html(params: {
  visa: any;
  settings?: any;
  agencyConfig?: any;
  language?: "auto" | VisaLangCode;
}) {
  const { visa = {}, settings = {}, agencyConfig = {}, language = "auto" } = params;
  const s = { ...(settings || {}), ...(agencyConfig?.config || {}) };
  const resolvedLang: VisaLangCode =
    language && language !== "auto"
      ? language
      : detectLanguageFromCountry(visa?.country);
  const isRtl = resolvedLang === "ar";

  const formatDmy = (val?: string) => {
    if (!val) return "---";
    const trimmed = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
      const [y, m, d] = trimmed.slice(0, 10).split("-");
      return `${d}/${m}/${y}`;
    }
    return trimmed;
  };

  // Live agency branding synchronized from General System Settings
  const agencyName =
    (isRtl ? agencyConfig?.agencyName || s.businessName || s.companyName || s.company_name_ar : null) ||
    agencyConfig?.agencyNameEn ||
    s.companyNameEn ||
    agencyConfig?.agencyName ||
    s.companyName ||
    "Authorized Travel Agency";
  const agencyNameEn =
    agencyConfig?.agencyNameEn ||
    s.companyNameEn ||
    s.company_name_en ||
    "AUTHORIZED TRAVEL AGENCY";
  const agencySubtitle =
    s.companySubtitle ||
    s.company_activity_ar ||
    s.receiptMessage ||
    (isRtl ? "للسفريات والسياحة وخدمات التأشيرات" : "International Travel & Visa Services");
  const agencyPhone = agencyConfig?.phone || s.phone || s.companyPhone || s.phone_primary || "";
  const agencyAddress = agencyConfig?.address || s.address || s.companyAddress || "";
  const agencyTax = agencyConfig?.taxNumber || s.taxNumber || s.companyTaxNumber || "";
  const agencyLicense = agencyConfig?.licenseNumber || s.companyCR || s.license_number || "";
  const rawPrintLogo = s.printLogo ?? settings?.printLogo;
  const allowLogo = rawPrintLogo !== false && rawPrintLogo !== "false";
  const logoUrl =
    agencyConfig?.logoUrl ||
    s.logoUrl ||
    s.logo_url ||
    "/assets/images/omnisystem_pro_logo_1784250216808.png";

  // Destination country mapping
  const countryRaw = String(visa.country || "المملكة العربية السعودية").trim();
  const cLow = countryRaw.toLowerCase();
  const isSaudi =
    countryRaw.includes("السعودية") || cLow.includes("saudi") || cLow.includes("ksa");
  const isTurkey = countryRaw.includes("تركيا") || cLow.includes("turkey") || cLow.includes("turkiye") || cLow.includes("türkiye");
  const isChina = countryRaw.includes("الصين") || cLow.includes("china") || cLow.includes("prc");
  const isIndia = countryRaw.includes("الهند") || cLow.includes("india");
  const isUSA = countryRaw.includes("أمريكا") || countryRaw.includes("امريكا") || countryRaw.includes("الولايات المتحدة") || cLow.includes("usa") || cLow.includes("united states") || cLow.includes("america");

  const mapCountryEn = (c: string) => {
    if (c.includes("السعودية") || c.toLowerCase().includes("saudi")) return "KINGDOM OF SAUDI ARABIA";
    if (c.includes("الإمارات") || c.toLowerCase().includes("uae") || c.toLowerCase().includes("emirates")) return "UNITED ARAB EMIRATES";
    if (c.includes("قطر") || c.toLowerCase().includes("qatar")) return "STATE OF QATAR";
    if (c.includes("الكويت") || c.toLowerCase().includes("kuwait")) return "STATE OF KUWAIT";
    if (c.includes("عمان") || c.toLowerCase().includes("oman")) return "SULTANATE OF OMAN";
    if (c.includes("الأردن") || c.toLowerCase().includes("jordan")) return "HASHEMITE KINGDOM OF JORDAN";
    if (c.includes("مصر") || c.toLowerCase().includes("egypt")) return "ARAB REPUBLIC OF EGYPT";
    if (isTurkey) return "REPUBLIC OF TURKIYE";
    if (isChina) return "PEOPLE'S REPUBLIC OF CHINA";
    if (isIndia) return "REPUBLIC OF INDIA";
    if (isUSA) return "UNITED STATES OF AMERICA";
    return c.toUpperCase();
  };

  const countryTitleLocal =
    resolvedLang === "tr" ? (isTurkey ? "TÜRKİYE CUMHURİYETİ" : mapCountryEn(countryRaw)) :
    resolvedLang === "zh" ? (isChina ? "中华人民共和国" : mapCountryEn(countryRaw)) :
    resolvedLang === "hi" ? (isIndia ? "भारत गणराज्य" : mapCountryEn(countryRaw)) :
    resolvedLang === "en" ? mapCountryEn(countryRaw) :
    (isSaudi ? "المملكة العربية السعودية" : countryRaw);

  const countryTitleEn = mapCountryEn(countryRaw);
  const portalBadgeTop = isSaudi ? "KSA" : isTurkey ? "TR" : isChina ? "CN" : isIndia ? "IN" : isUSA ? "USA" : "VISA";
  const portalBadgeBottom = "VISA";

  const LABELS: Record<VisaLangCode, {
    docTitle: string;
    visaNo: string;
    validFrom: string;
    duration: string;
    daysUnit: string;
    passportNo: string;
    placeOfIssue: string;
    name: string;
    birthDate: string;
    nationality: string;
    visaType: string;
    operatorUmrah: string;
    operatorOffice: string;
    externalAgent: string;
    appNo: string;
    borderNo: string;
    taxId: string;
    licNo: string;
    defaultEmbassy: string;
  }> = {
    ar: {
      docTitle: "تأشيرة صادرة",
      visaNo: "رقم التأشيرة",
      validFrom: "صالحة اعتبارا من",
      duration: "مدة الإقامة",
      daysUnit: "يوم",
      passportNo: "رقم جواز السفر",
      placeOfIssue: "مصدر التأشيرة",
      name: "الاسم",
      birthDate: "تاريخ الميلاد",
      nationality: "الجنسية",
      visaType: "نوع التأشيرة",
      operatorUmrah: "مكتب العمرة",
      operatorOffice: "المكتب المفوض",
      externalAgent: "الوكيل الخارجي",
      appNo: "رقم الطلب",
      borderNo: "رقم الحدود",
      taxId: "الرقم الضريبي",
      licNo: "ترخيص",
      defaultEmbassy: `سفارة ${countryRaw}`,
    },
    tr: {
      docTitle: "Düzenlenen Vize Belgesi",
      visaNo: "Vize Numarası",
      validFrom: "Geçerlilik Başlangıcı",
      duration: "Kalış Süresi",
      daysUnit: "Gün",
      passportNo: "Pasaport Numarası",
      placeOfIssue: "Düzenleyen Makam",
      name: "Adı Soyadı",
      birthDate: "Doğum Tarihi",
      nationality: "Uyruğu",
      visaType: "Vize Türü",
      operatorUmrah: "Umre Ofisi",
      operatorOffice: "Yetkili Ofis",
      externalAgent: "Dış Acente",
      appNo: "Başvuru Numarası",
      borderNo: "Sınır / Referans No",
      taxId: "Vergi No",
      licNo: "Lisans",
      defaultEmbassy: `${isTurkey ? "Türkiye Cumhuriyeti Büyükelçiliği" : `${countryTitleEn} Embassy`}`,
    },
    zh: {
      docTitle: "电子签证签发单",
      visaNo: "签证号码",
      validFrom: "生效日期",
      duration: "停留期限",
      daysUnit: "天",
      passportNo: "护照号码",
      placeOfIssue: "签发机关",
      name: "申请人姓名",
      birthDate: "出生日期",
      nationality: "国籍",
      visaType: "签证类别",
      operatorUmrah: "朝觐代理处",
      operatorOffice: "授权代办机构",
      externalAgent: "境外代理商",
      appNo: "申请编号",
      borderNo: "口岸/参考编号",
      taxId: "税号",
      licNo: "许可证",
      defaultEmbassy: isChina ? "中华人民共和国驻外使领馆" : `${countryTitleEn} Embassy`,
    },
    hi: {
      docTitle: "जारी किया गया वीज़ा दस्तावेज़",
      visaNo: "वीज़ा संख्या",
      validFrom: "वैधता आरंभ",
      duration: "ठहरने की अवधि",
      daysUnit: "दिन",
      passportNo: "पासपोर्ट संख्या",
      placeOfIssue: "जारी करने का स्थान",
      name: "नाम",
      birthDate: "जन्म तिथि",
      nationality: "राष्ट्रीयता",
      visaType: "वीज़ा प्रकार",
      operatorUmrah: "उमराह कार्यालय",
      operatorOffice: "अधिकृत कार्यालय",
      externalAgent: "बाहरी एजेंट",
      appNo: "आवेदन संख्या",
      borderNo: "सीमा संख्या",
      taxId: "कर संख्या",
      licNo: "लाइसेंस",
      defaultEmbassy: isIndia ? "भारतीय दूतावास / वाणिज्य दूतावास" : `${countryTitleEn} Embassy`,
    },
    en: {
      docTitle: "Issued Electronic Visa",
      visaNo: "Visa No.",
      validFrom: "Valid From",
      duration: "Duration of Stay",
      daysUnit: "Days",
      passportNo: "Passport No.",
      placeOfIssue: "Place of Issue",
      name: "Full Name",
      birthDate: "Date of Birth",
      nationality: "Nationality",
      visaType: "Type of Visa",
      operatorUmrah: "Umrah Operator",
      operatorOffice: "Delegated Office",
      externalAgent: "External Agent",
      appNo: "Application No.",
      borderNo: "Border / Ref No.",
      taxId: "Tax ID",
      licNo: "License",
      defaultEmbassy: `${countryTitleEn} Embassy`,
    },
  };
  const TL = LABELS[resolvedLang];

  // Visa core identifiers & dates
  const issuedVisaNo = String(visa.issued_visa_number || visa.visa_number || `VSA-${visa.id || "0001"}`).trim();
  const applicationNo = String(visa.application_number || visa.service_voucher_no || visa.visa_number || `APP-${visa.id || "0001"}`).trim();
  const validFrom = formatDmy(visa.issue_date || visa.inward_date || visa.application_date || new Date().toISOString().slice(0, 10));
  const validUntil = visa.expiry_date ? formatDmy(visa.expiry_date) : "";
  const durationNum = Number(visa.duration_days || 90);
  const durationDisplay = isRtl
    ? `<span dir="ltr" style="display:inline-block;">${durationNum} Days</span> &nbsp;&nbsp;-&nbsp;&nbsp; <span>${durationNum} يوم</span>`
    : `<span>${durationNum} ${TL.daysUnit}</span>${resolvedLang !== "en" ? ` &nbsp;-&nbsp; <span>${durationNum} Days</span>` : ""}`;
  const passportNo = String(visa.passport_number || "---").trim().toUpperCase();

  // Place of issue & traveler fields
  const rawEmbassy = visa.embassy_name || visa.embassy_entity || "";
  const placeOfIssueHtml = rawEmbassy
    ? escapeVisaHtml(rawEmbassy)
    : isSaudi
    ? `<span dir="ltr">Saudi Digital Embassy</span> &nbsp;-&nbsp; <span>السفارة السعودية الرقمية</span>`
    : escapeVisaHtml(TL.defaultEmbassy);
  const paxNameAr = visa.passenger_name_ar || visa.customer_name || "---";
  const paxNameEn = visa.passenger_name_en || "";
  const paxFullDisplay =
    paxNameEn && paxNameAr && paxNameEn !== paxNameAr
      ? `<div>${escapeVisaHtml(isRtl ? paxNameAr : paxNameEn)}</div><div dir="ltr" style="font-size:8.8pt;color:#334155;text-transform:uppercase;margin-top:1px;">${escapeVisaHtml(isRtl ? paxNameEn : paxNameAr)}</div>`
      : escapeVisaHtml(paxNameEn || paxNameAr);

  const birthDateDisplay = formatDmy(visa.passenger_dob || visa.dob);

  const rawNat = String(visa.passenger_nationality || visa.nationality || "اليمن").trim();
  const mapNationality = (n: string) => {
    const low = n.toLowerCase();
    const fmt = (local: string, enLabel: string, code: string) => ({
      labelHtml: resolvedLang === "en" ? escapeVisaHtml(enLabel) : `<span>${escapeVisaHtml(local)}</span> &nbsp;-&nbsp; <span dir="ltr">${escapeVisaHtml(enLabel)}</span>`,
      code
    });
    if (low.includes("يمن") || low.includes("yemen")) return fmt(isRtl ? "اليمن" : "Yemen", "Yemen", "YEM");
    if (low.includes("سعود") || low.includes("saudi")) return fmt(isRtl ? "السعودية" : "Saudi Arabia", "Saudi Arabia", "SAU");
    if (low.includes("مصر") || low.includes("egypt")) return fmt(isRtl ? "مصر" : "Egypt", "Egypt", "EGY");
    if (low.includes("أردن") || low.includes("jordan")) return fmt(isRtl ? "الأردن" : "Jordan", "Jordan", "JOR");
    if (low.includes("سودان") || low.includes("sudan")) return fmt(isRtl ? "السودان" : "Sudan", "Sudan", "SDN");
    if (low.includes("سوري") || low.includes("syria")) return fmt(isRtl ? "سوريا" : "Syria", "Syria", "SYR");
    if (low.includes("فلسطين") || low.includes("palest")) return fmt(isRtl ? "فلسطين" : "Palestine", "Palestine", "PSE");
    if (low.includes("عراق") || low.includes("iraq")) return fmt(isRtl ? "العراق" : "Iraq", "Iraq", "IRQ");
    if (low.includes("مغرب") || low.includes("morocc")) return fmt(isRtl ? "المغرب" : "Morocco", "Morocco", "MAR");
    if (low.includes("باكستان") || low.includes("pakist")) return fmt(isRtl ? "باكستان" : "Pakistan", "Pakistan", "PAK");
    if (low.includes("هند") || low.includes("india")) return fmt(resolvedLang === "hi" ? "भारत" : isRtl ? "الهند" : "India", "India", "IND");
    if (low.includes("صين") || low.includes("china") || low.includes("chinese")) return fmt(resolvedLang === "zh" ? "中国" : isRtl ? "الصين" : "China", "China", "CHN");
    if (low.includes("ترك") || low.includes("turk")) return fmt(resolvedLang === "tr" ? "Türkiye" : isRtl ? "تركيا" : "Turkiye", "Turkiye", "TUR");
    if (low.includes("أمريك") || low.includes("امريك") || low.includes("usa") || low.includes("america")) return fmt(isRtl ? "أمريكا" : "United States", "United States", "USA");
    return { labelHtml: escapeVisaHtml(n), code: n.replace(/[^A-Z]/gi, "").slice(0, 3).toUpperCase() || "XXX" };
  };
  const natInfo = mapNationality(rawNat);

  const rawVisaType = String(visa.visa_type || "عمرة").replace(/^\d+\s*[-–.]\s*/, "").trim();
  const isUmrah = rawVisaType.includes("عمرة") || rawVisaType.includes("عمره") || rawVisaType.toLowerCase().includes("umrah");
  const mapVisaTypeDisplay = (vt: string) => {
    const l = vt.toLowerCase();
    const pair = (trTxt: string, zhTxt: string, hiTxt: string, arTxt: string, enTxt: string) => {
      if (resolvedLang === "tr") return `${trTxt} &nbsp;-&nbsp; ${enTxt}`;
      if (resolvedLang === "zh") return `${zhTxt} &nbsp;-&nbsp; ${enTxt}`;
      if (resolvedLang === "hi") return `${hiTxt} &nbsp;-&nbsp; ${enTxt}`;
      if (resolvedLang === "en") return enTxt;
      return `<span dir="ltr">${enTxt}</span> &nbsp;-&nbsp; <span>${arTxt}</span>`;
    };
    if (vt.includes("عمرة") || vt.includes("عمره") || l.includes("umrah")) return pair("Umre Vizesi", "朝觐签证", "उमराह वीज़ा", "عمرة", "Umrah");
    if (vt.includes("حج") || l.includes("hajj")) return pair("Hac Vizesi", "朝圣签证", "हज वीज़ा", "حج", "Hajj");
    if (vt.includes("سياح") || l.includes("tour")) return pair("Turist Vizesi", "旅游签证", "पर्यटक वीज़ा", "سياحة", "Tourism");
    if (vt.includes("عائلي") || l.includes("family")) return pair("Aile Ziyaret Vizesi", "探亲签证", "पारिवारिक विज़िट", "زيارة عائلية", "Family Visit");
    if (vt.includes("زيارة") || l.includes("visit")) return pair("Ziyaret Vizesi", "访问签证", "विज़िट वीज़ा", "زيارة", "Visit");
    if (vt.includes("عمل") || l.includes("work")) return pair("Çalışma Vizesi", "工作签证", "कार्य वीज़ा", "عمل", "Work");
    if (vt.includes("علاج") || l.includes("medical")) return pair("Tedavi Vizesi", "医疗签证", "चिकित्सा वीज़ा", "علاجية", "Medical");
    if (vt.includes("دراس") || l.includes("student")) return pair("Öğrenci Vizesi", "学生签证", "छात्र वीज़ा", "دراسية", "Student");
    if (vt.includes("مرور") || vt.includes("ترانزيت") || l.includes("transit")) return pair("Transit Vize", "过境签证", "ट्रांजिट वीज़ा", "مرور", "Transit");
    return escapeVisaHtml(vt);
  };
  const visaTypeDisplayHtml = mapVisaTypeDisplay(rawVisaType);

  const operatorLabelLocal = isUmrah ? TL.operatorUmrah : TL.operatorOffice;
  const operatorLabelEn = isUmrah ? "Umrah Operator" : "Delegated Office";
  const operatorName =
    visa.supplier_office_official_name ||
    visa.supplier_office_name ||
    (isRtl ? "وكالتنا المباشرة" : "Direct Agency");
  const externalAgentName = agencyName;

  // Barcodes & QR codes
  const visaBarcodeSvg = renderLinearBarcodeSvg(issuedVisaNo, 220, 28);
  const appBarcodeSvg = renderLinearBarcodeSvg(applicationNo, 220, 28);
  const qrPayloadRight = JSON.stringify({
    visaNo: issuedVisaNo,
    appNo: applicationNo,
    passport: passportNo,
    agency: agencyName,
    validFrom,
  });
  const qrPayloadLeft = `VISA:${issuedVisaNo}|APP:${applicationNo}|PPT:${passportNo}|NAT:${natInfo.code}|AGENCY:${agencyName}`;
  const qrRightSvg = renderSyncQrSvg(qrPayloadRight, 76);
  const qrLeftSvg = renderSyncQrSvg(qrPayloadLeft, 76);
  const chevronStrip = renderPurpleChevronStripSvg();

  // MRZ 2-line OCR string (44 chars each, strictly sanitized)
  const sanitizeMrz = (str: string) =>
    String(str || "")
      .toUpperCase()
      .replace(/[^A-Z0-9\s]/g, "")
      .trim()
      .replace(/\s+/g, "<");
  const mrzCountry = isSaudi ? "SAU" : isTurkey ? "TUR" : isChina ? "CHN" : isIndia ? "IND" : isUSA ? "USA" : mapCountryEn(countryRaw).replace(/[^A-Z]/g, "").slice(0, 3).padEnd(3, "X");
  const mrzNamePart = sanitizeMrz(paxNameEn || paxNameAr || "TRAVELER") || "TRAVELER";
  const mrzLine1 = `V<${mrzCountry}${mrzNamePart}`.padEnd(44, "<").slice(0, 44);
  const mrzPass = (passportNo.replace(/[^A-Z0-9]/g, "") || "00000000").padEnd(9, "<").slice(0, 9);
  const dobParts = (visa.passenger_dob || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  const mrzDob = dobParts ? `${dobParts[1].slice(2)}${dobParts[2]}${dobParts[3]}` : "000101";
  const expParts = (visa.expiry_date || visa.issue_date || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  const mrzExp = expParts ? `${expParts[1].slice(2)}${expParts[2]}${expParts[3]}` : "261231";
  const mrzSex = visa.passenger_gender === "F" || visa.passenger_gender === "أنثى" ? "F" : "M";
  const mrzLine2 = `${mrzPass}0${natInfo.code}${mrzDob}0${mrzSex}${mrzExp}0${issuedVisaNo.replace(/[^A-Z0-9]/g, "").slice(-6)}`.padEnd(44, "<").slice(0, 44);

  let noticeBlockHtml = "";
  if (resolvedLang === "tr") {
    noticeBlockHtml = `
      <div class="notice-red-ar">Lütfen seyahatten önce yolcu, pasaport numarası ve vize geçerlilik tarihlerini kontrol ediniz ve Türkiye Cumhuriyeti mevzuatına uyunuz.</div>
      <div class="notice-red-en" dir="ltr">Please verify all traveler, passport, and validity details prior to travel and comply with destination country regulations.</div>
    `;
  } else if (resolvedLang === "zh") {
    noticeBlockHtml = `
      <div class="notice-red-ar">请在出行前仔细核对旅客姓名、护照号码及签证有效期，并严格遵守目的地国家出入境及停留法规。</div>
      <div class="notice-red-en" dir="ltr">Please verify all traveler, passport, and validity details prior to travel and comply with destination country regulations.</div>
    `;
  } else if (resolvedLang === "hi") {
    noticeBlockHtml = `
      <div class="notice-red-ar">कृपया यात्रा से पहले यात्री का नाम, पासपोर्ट संख्या और वीज़ा की वैधता जांच लें तथा गंतव्य देश के नियमों का पालन करें।</div>
      <div class="notice-red-en" dir="ltr">Please verify all traveler, passport, and validity details prior to travel and comply with destination country regulations.</div>
    `;
  } else if (resolvedLang === "en") {
    noticeBlockHtml = `
      <div class="notice-red-en" dir="ltr">Please verify all traveler, passport, and validity details prior to travel and comply strictly with destination country immigration regulations.</div>
    `;
  } else if (isUmrah || isSaudi) {
    noticeBlockHtml = `
      <div class="notice-red-ar">غير مصرح بالحج أو الدخول إلى المملكة العربية السعودية أو البقاء فيها خلال المدة ( من 01 ذي القعدة إلى 14 ذي الحجة )</div>
      <div class="notice-red-en" dir="ltr">Not permitted for Hajj or to enter or stay in the Kingdom of Saudi Arabia during the period ( from 01 Dhu al-Qi'dah to 14 Dhu al-Hijjah )</div>
      ${
        isUmrah
          ? `<div class="notice-dark-ar">بعد الدخول الأول يتطلب الحصول على تصريح عمرة مسبق وباقة عمرة مؤكدة من وزارة الحج والعمرة</div>
             <div class="notice-dark-en" dir="ltr">After the first entry, it is required to obtain a prior Umrah permit and a confirmed Umrah package from the Ministry of Hajj and Umrah</div>`
          : `<div class="notice-dark-ar">يجب الالتزام بمدة الإقامة المحددة ومغادرة المملكة قبل انتهاء صلاحية التأشيرة المقررة نظاماً</div>
             <div class="notice-dark-en" dir="ltr">Holder must abide by the authorized duration of stay and depart before the expiry date in accordance with regulations</div>`
      }
    `;
  } else {
    noticeBlockHtml = `
      <div class="notice-red-ar">يُرجى التحقق من صحة بيانات المسافر ورقم الجواز وتاريخ الصلاحية قبل السفر والالتزام بأنظمة البلد المضيف</div>
      <div class="notice-red-en" dir="ltr">Please verify all traveler, passport, and validity details prior to travel and comply with destination country regulations</div>
    `;
  }

  const baseHref = typeof window !== "undefined" && window.location?.origin ? `<base href="${window.location.origin}/" />` : "";

  return `<!DOCTYPE html>
<html dir="${isRtl ? "rtl" : "ltr"}" lang="${resolvedLang}">
<head>
  <meta charset="UTF-8">
  ${baseHref}
  <title>${escapeVisaHtml(TL.docTitle)} - ${escapeVisaHtml(issuedVisaNo)}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Amiri:wght@700&family=Cairo:wght@400;600;700;800;900&family=Noto+Sans+Devanagari:wght@400;600;700&family=Noto+Sans+SC:wght@400;600;700&family=Tajawal:wght@400;500;700;800;900&display=swap');
    @page {
      size: A4 portrait;
      margin: 10mm 12mm;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Tajawal', 'Cairo', 'Noto Sans SC', 'Noto Sans Devanagari', 'Segoe UI', Tahoma, sans-serif;
      background: #ffffff;
      color: #0f172a;
      font-size: 10pt;
      line-height: 1.45;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      padding: 6px;
    }
    .visa-sheet {
      width: 100%;
      max-width: 190mm;
      margin: 0 auto;
      background: #ffffff;
      padding: 8px 10px 6px 10px;
    }
    /* Top Header */
    .visa-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding-bottom: 8px;
      border-bottom: 1.5px solid #cbd5e1;
      gap: 12px;
      direction: ltr;
    }
    .header-left-col {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .ksa-visa-brand {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .ksa-visa-crest {
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .ksa-visa-titles {
      line-height: 1.15;
    }
    .ksa-visa-main {
      font-size: 15pt;
      font-weight: 900;
      letter-spacing: 0.5px;
      color: #0f172a;
    }
    .ksa-visa-ar {
      font-size: 8pt;
      font-weight: 700;
      color: #475569;
    }
    .intl-visa-brand {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      line-height: 1.1;
    }
    .portal-code {
      font-size: 14pt;
      font-weight: 900;
      color: #0f172a;
      letter-spacing: 0.5px;
    }
    .portal-sub {
      font-size: 8pt;
      font-weight: 700;
      color: #64748b;
    }
    .header-right-col {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 10px;
      direction: rtl;
    }
    .authority-emblem-wrap {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .authority-text-block {
      text-align: right;
    }
    .authority-ar {
      font-family: 'Amiri', 'Cairo', serif;
      font-size: 15pt;
      font-weight: 700;
      color: #1e293b;
      line-height: 1.15;
    }
    .authority-en {
      font-size: 8pt;
      font-weight: 700;
      letter-spacing: 0.6px;
      color: #334155;
      margin-top: 2px;
    }
    /* Bilingual 3-Column Rows (English Left, Value Center, Arabic Right) */
    .bi-table {
      width: 100%;
      border-collapse: collapse;
      direction: ltr;
    }
    .bi-table tr {
      border-bottom: 1px solid #cbd5e1;
    }
    .bi-table tr:last-child {
      border-bottom: none;
    }
    .bi-table td {
      padding: 6.5px 6px;
      vertical-align: middle;
    }
    .col-en {
      width: 25%;
      text-align: left;
      direction: ltr;
      font-weight: 600;
      font-size: 9pt;
      color: #334155;
    }
    .col-val {
      width: 50%;
      text-align: center;
      font-weight: 800;
      font-size: 10pt;
      color: #0f172a;
    }
    .col-ar {
      width: 25%;
      text-align: right;
      direction: rtl;
      font-weight: 700;
      font-size: 9.5pt;
      color: #1e293b;
    }
    .chevron-strip {
      margin: 6px 0 4px 0;
      line-height: 0;
    }
    /* Barcode Section */
    .barcode-section {
      padding: 8px 0 6px 0;
      border-top: 1px solid #cbd5e1;
      direction: ltr;
    }
    .barcode-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 6px;
    }
    .barcode-row:last-child {
      margin-bottom: 0;
    }
    .barcode-label-en {
      width: 25%;
      text-align: left;
      direction: ltr;
      font-weight: 600;
      font-size: 9pt;
      color: #334155;
    }
    .barcode-center {
      width: 50%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
    }
    .barcode-num {
      font-family: monospace;
      font-size: 9pt;
      font-weight: 800;
      letter-spacing: 1px;
      margin-top: 2px;
      color: #0f172a;
    }
    .barcode-label-ar {
      width: 25%;
      text-align: right;
      direction: rtl;
      font-weight: 700;
      font-size: 9.5pt;
      color: #1e293b;
    }
    /* Notice Section */
    .notice-box {
      text-align: center;
      padding: 10px 8px 8px 8px;
      line-height: 1.6;
    }
    .notice-red-ar {
      color: #b91c1c;
      font-weight: 700;
      font-size: 8.8pt;
    }
    .notice-red-en {
      color: #b91c1c;
      font-weight: 600;
      font-size: 8.2pt;
      margin-bottom: 5px;
    }
    .notice-dark-ar {
      color: #1e293b;
      font-weight: 700;
      font-size: 8.5pt;
    }
    .notice-dark-en {
      color: #334155;
      font-weight: 600;
      font-size: 8pt;
    }
    /* Footer QR + Agency Info */
    .footer-qr-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 6px 4px;
      direction: ltr;
      gap: 12px;
    }
    .qr-box {
      padding: 2px;
      border: 1px solid #e2e8f0;
      background: #ffffff;
      flex-shrink: 0;
    }
    .footer-agency-center {
      text-align: center;
      font-size: 8pt;
      color: #475569;
      flex: 1;
      line-height: 1.45;
    }
    .footer-agency-center strong {
      color: #0f172a;
      font-size: 9pt;
      display: block;
    }
    .agency-head-ar {
      font-weight: 800;
      color: #0f172a;
    }
    .agency-head-en {
      font-weight: 700;
      color: #334155;
      font-size: 7.8pt;
    }
    .agency-contacts {
      font-size: 7.2pt;
      color: #64748b;
      margin-top: 1px;
    }
    .mrz-block {
      margin-top: 6px;
      padding: 6px 8px 2px 8px;
      border-top: 1px dashed #cbd5e1;
      text-align: center;
      direction: ltr;
      font-family: 'Courier New', Courier, monospace;
      font-size: 9pt;
      font-weight: 700;
      letter-spacing: 1.4px;
      color: #0f172a;
      line-height: 1.4;
      white-space: pre;
      overflow: hidden;
    }
  </style>
</head>
<body>
  <div class="visa-sheet">
    <!-- Top Header -->
    <div class="visa-header">
      <div class="header-left-col">
        ${isSaudi ? renderKsaVisaLogoSvg() : `
          <div class="intl-visa-brand">
            <span class="portal-code">${portalBadgeTop}</span>
            <span class="portal-sub">E-VISA</span>
          </div>
        `}
      </div>

      <div class="header-right-col">
        <div class="authority-emblem-wrap">
          ${isSaudi ? renderSaudiEmblemSvg("#15803d") : ""}
          <div class="authority-text-block">
            <div class="authority-ar">${escapeVisaHtml(countryTitleLocal)}</div>
            <div class="authority-en" dir="ltr">${escapeVisaHtml(countryTitleEn)}</div>
          </div>
        </div>
      </div>
    </div>

    <!-- Top Summary Table (Exact 3 rows matching official reference image) -->
    <table class="bi-table top-table">
      <tbody>
        <tr>
          <td class="col-en">Valid From</td>
          <td class="col-val" dir="ltr">${escapeVisaHtml(validFrom)}${validUntil ? ` <span style="font-size:8pt;color:#64748b;font-weight:600;">(— ${escapeVisaHtml(validUntil)})</span>` : ""}</td>
          <td class="col-ar">${TL.validFrom}</td>
        </tr>
        <tr>
          <td class="col-en">Duration of Stay</td>
          <td class="col-val">${durationDisplay}</td>
          <td class="col-ar">${TL.duration}</td>
        </tr>
        <tr>
          <td class="col-en">Passport No.</td>
          <td class="col-val" dir="ltr" style="font-family:monospace;font-size:10.5pt;letter-spacing:1px;">${escapeVisaHtml(passportNo)}</td>
          <td class="col-ar">${TL.passportNo}</td>
        </tr>
      </tbody>
    </table>

    <!-- Purple Divider 1 -->
    <div class="chevron-strip">${chevronStrip}</div>

    <!-- Main Visa Details Table (Exact 7 rows matching official reference image) -->
    <table class="bi-table middle-table">
      <tbody>
        <tr>
          <td class="col-en">Place of issue</td>
          <td class="col-val">${placeOfIssueHtml}</td>
          <td class="col-ar">${TL.placeOfIssue}</td>
        </tr>
        <tr>
          <td class="col-en">Name</td>
          <td class="col-val">${paxFullDisplay}</td>
          <td class="col-ar">${TL.name}</td>
        </tr>
        <tr>
          <td class="col-en">Birth Date</td>
          <td class="col-val" dir="ltr">${escapeVisaHtml(birthDateDisplay)}</td>
          <td class="col-ar">${TL.birthDate}</td>
        </tr>
        <tr>
          <td class="col-en">Nationality</td>
          <td class="col-val">${natInfo.labelHtml}</td>
          <td class="col-ar">${TL.nationality}</td>
        </tr>
        <tr>
          <td class="col-en">Type Of Visa</td>
          <td class="col-val">${visaTypeDisplayHtml}</td>
          <td class="col-ar">${TL.visaType}</td>
        </tr>
        <tr>
          <td class="col-en">${operatorLabelEn}</td>
          <td class="col-val">${escapeVisaHtml(operatorName)}</td>
          <td class="col-ar">${operatorLabelLocal}</td>
        </tr>
        <tr>
          <td class="col-en">External Agent</td>
          <td class="col-val">${escapeVisaHtml(externalAgentName)}</td>
          <td class="col-ar">${TL.externalAgent}</td>
        </tr>
      </tbody>
    </table>

    <!-- Dual Linear Barcode Block (Matching official reference image) -->
    <div class="barcode-section">
      <div class="barcode-row">
        <div class="barcode-label-en">Visa No.</div>
        <div class="barcode-center">
          ${visaBarcodeSvg}
          <div class="barcode-num" dir="ltr">${escapeVisaHtml(issuedVisaNo)}</div>
        </div>
        <div class="barcode-label-ar">${TL.visaNo}</div>
      </div>
      <div class="barcode-row">
        <div class="barcode-label-en">Application No.</div>
        <div class="barcode-center">
          ${appBarcodeSvg}
          <div class="barcode-num" dir="ltr">${escapeVisaHtml(applicationNo)}</div>
        </div>
        <div class="barcode-label-ar">${TL.appNo}</div>
      </div>
    </div>

    <!-- Bilingual Compliance & Restriction Notices -->
    <div class="notice-box">
      ${noticeBlockHtml}
      ${visa.border_number ? `<div style="margin-top:6px;font-size:8.5pt;font-weight:700;color:#0f172a;">${TL.borderNo} (Border No.): <span dir="ltr" style="font-family:monospace;">${escapeVisaHtml(visa.border_number)}</span></div>` : ""}
    </div>

    <!-- Purple Divider 2 -->
    <div class="chevron-strip">${chevronStrip}</div>

    <!-- Footer QR Verification & Agency Stamp -->
    <div class="footer-qr-row">
      <div class="qr-box">${qrLeftSvg}</div>
      <div class="footer-agency-center">
        <strong class="agency-head-ar">${escapeVisaHtml(agencyName)}</strong>
        <div class="agency-head-en">${escapeVisaHtml(agencyNameEn)}</div>
        ${(agencyPhone || agencyAddress) ? `<div class="agency-contacts">${escapeVisaHtml([agencyAddress, agencyPhone].filter(Boolean).join(" • "))}</div>` : ""}
      </div>
      <div class="qr-box">${qrRightSvg}</div>
    </div>

    <!-- Machine Readable Zone (MRZ) -->
    <div class="mrz-block">${escapeVisaHtml(mrzLine1)}&#10;${escapeVisaHtml(mrzLine2)}</div>
  </div>
</body>
</html>`;
}



