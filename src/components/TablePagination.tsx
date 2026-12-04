import React from "react";
import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";

interface TablePaginationProps {
  totalItems: number;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: number[];
  className?: string;
}

export function TablePagination({
  totalItems,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [25, 50, 100, 200],
  className = "",
}: TablePaginationProps) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIdx = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, safePage * pageSize);

  if (totalItems <= pageSizeOptions[0] && totalPages <= 1 && !onPageSizeChange) {
    return null;
  }

  return (
    <div
      dir="rtl"
      className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-slate-200/80 bg-slate-50/70 text-xs text-slate-600 ${className}`}
    >
      <div className="flex items-center gap-2 font-medium">
        <span>
          عرض <strong className="text-slate-900">{startIdx.toLocaleString("en-US")}</strong> -{" "}
          <strong className="text-slate-900">{endIdx.toLocaleString("en-US")}</strong> من أصل{" "}
          <strong className="text-slate-900">{totalItems.toLocaleString("en-US")}</strong> سجل
        </span>
        {onPageSizeChange && (
          <select
            aria-label="عدد الصفوف في الصفحة"
            value={pageSize}
            onChange={(e) => {
              onPageSizeChange(Number(e.target.value));
              onPageChange(1);
            }}
            className="h-7 rounded-md border border-slate-300 bg-white px-2 text-xs font-bold text-slate-700 focus:outline-none focus:ring-1 focus:ring-blue-500"
          >
            {pageSizeOptions.map((opt) => (
              <option key={opt} value={opt}>
                {opt} / صفحة
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 w-7 p-0"
          disabled={safePage <= 1}
          onClick={() => onPageChange(1)}
          title="الصفحة الأولى"
        >
          <ChevronsRight className="w-3.5 h-3.5" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 w-7 p-0"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          title="السابق"
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </Button>
        <span className="px-2.5 text-xs font-bold text-slate-800">
          {safePage} / {totalPages}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 w-7 p-0"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          title="التالي"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 w-7 p-0"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(totalPages)}
          title="الصفحة الأخيرة"
        >
          <ChevronsLeft className="w-3.5 h-3.5" />
        </Button>
      </div>
    </div>
  );
}
