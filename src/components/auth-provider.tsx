import { createContext, useContext, useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useGetMe, getGetMeQueryKey } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import type { User } from "@workspace/api-client-react";
import { KeyRound, Lock, Eye, EyeOff, LogOut, ShieldCheck, AlertCircle } from "lucide-react";
import { PageLoader } from "@/components/PageLoader";
import { prefetchUserCoreRoutes } from "@/lib/route-loaders";
import {
  getStoredAuthToken,
  setStoredAuthToken,
  clearStoredAuthToken,
} from "@/lib/safe-storage";
import {
  BRANCH_ADMIN_ALLOWED_PREFIXES,
  isBranchManagerRole,
  isPathAllowedForUser,
  getDefaultLandingRoute,
  isFullAdminUser,
  isModuleAllowed,
} from "@/lib/permissions";

export const TransitionPathContext = createContext<string | null>(null);

type AuthContextType = {
  user: User | null;
  isLoading: boolean;
  login: (token: string, user?: User) => void;
  logout: () => void;
};

const AuthContext = createContext<AuthContextType | null>(null);

function getStoredToken(): string | null {
  return getStoredAuthToken();
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [location, setLocation] = useLocation();
  const [token, setToken] = useState<string | null>(getStoredToken);
  const queryClient = useQueryClient();

  const { data: user, isLoading, error } = useGetMe({
    query: {
      enabled: !!token,
      retry: false,
      queryKey: getGetMeQueryKey(),
    },
  });

  useEffect(() => {
    if (user) {
      prefetchUserCoreRoutes(user);
    }
  }, [user]);

  useEffect(() => {
    // If the server returns an explicit authentication error (401/403)
    if (error && token) {
      clearStoredAuthToken();
      setToken(null);
      queryClient.setQueryData(getGetMeQueryKey(), null);
      if (location !== "/login") {
        setLocation("/login");
      }
    }
  }, [error, token, location, setLocation, queryClient]);

  const login = (newToken: string, newUser?: User) => {
    setStoredAuthToken(newToken);
    setToken(newToken);
    if (newUser) {
      queryClient.setQueryData(getGetMeQueryKey(), newUser);
    }
    queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() });
  };

  const logout = () => {
    clearStoredAuthToken();
    setToken(null);
    queryClient.setQueryData(getGetMeQueryKey(), null);
    setLocation("/login");
  };

  return (
    <AuthContext.Provider value={{ user: user ?? null, isLoading: !!token && isLoading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}

const ADMIN_ONLY_PREFIXES = [
  "/users",
  "/audit",
  "/licenses",
  "/branches",
  "/currencies",
  "/backup-restore",
  "/backup",
  "/system-backup",
  "/settings",
  "/main-server-settings",
  "/device-management",
  "/document-print-settings",
];

function computeRouteAccess(user: User, path: string, requireAdmin: boolean, requireDeveloper: boolean): boolean {
  const role = String(user.role || "");
  const isDev = role === "developer" || user.username?.toLowerCase() === "developer";
  if (requireDeveloper && !isDev) return false;
  if (isDev) return true;

  // Enforce module-based path permissions
  if (!isPathAllowedForUser(user, path)) {
    return false;
  }

  const isBranchAdminPath = BRANCH_ADMIN_ALLOWED_PREFIXES.some((p) => path === p || path.startsWith(p + "/"));
  const isAdminOnlyPath = ADMIN_ONLY_PREFIXES.some((p) => path === p || path.startsWith(p + "/"));
  const hasExplicitModules = Array.isArray(user.allowed_modules) && user.allowed_modules.length > 0;
  const isStrictAdmin = isFullAdminUser(user);
  const isBranchManager = isBranchManagerRole(user);

  if (isBranchAdminPath && (isStrictAdmin || isBranchManager)) {
    return true;
  }

  if (isAdminOnlyPath) {
    if (hasExplicitModules) {
      return isModuleAllowed(user, "sys_admin");
    }
    return isStrictAdmin;
  }

  if (requireAdmin) {
    const isStaff =
      isStrictAdmin ||
      [
        "super_admin",
        "branch_manager",
        "branch_accountant",
        "branch_cashier",
        "branch_sales",
        "branch_supervisor",
        "مدير فرع",
        "محاسب فرع",
        "كاشير فرع",
        "موظف مبيعات فرع",
        "website_manager",
        "مدير الموقع الإلكتروني",
        "accountant",
        "محاسب",
        "sales",
        "موظف مبيعات",
        "موظف مبيعات وحجوزات سياحية",
        "gds_spec",
        "أخصائي أنظمة GDS وإصدار التذاكر",
        "purchasing",
        "موظف مشتريات",
        "مسؤول مشتريات الخدمات والموردين",
        "storekeeper",
        "inventory",
        "أمين مخزن",
        "hr",
        "شؤون موظفين",
        "cashier",
        "كاشير",
      ].includes(role.toLowerCase()) ||
      ["مدير الموقع الإلكتروني", "مدير فرع", "محاسب فرع", "كاشير فرع", "موظف مبيعات فرع", "محاسب", "موظف مبيعات", "موظف مبيعات وحجوزات سياحية", "أخصائي أنظمة GDS وإصدار التذاكر", "موظف مشتريات", "مسؤول مشتريات الخدمات والموردين", "أمين مخزن", "شؤون موظفين", "كاشير"].includes(role);
    return isStaff || hasExplicitModules;
  }

  return true;
}

function ForcePasswordChangeScreen({ user }: { user: User }) {
  const { login, logout } = useAuth();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cur = currentPassword.trim();
    const nxt = newPassword.trim();
    const cnf = confirmPassword.trim();

    if (!cur) {
      setErrorMsg("يرجى إدخال كلمة المرور الحالية.");
      return;
    }
    if (nxt.length < 6) {
      setErrorMsg("كلمة المرور الجديدة يجب أن تتكون من 6 أرقام أو أحرف على الأقل.");
      return;
    }
    if (nxt === cur) {
      setErrorMsg("يرجى اختيار كلمة مرور جديدة مختلفة عن كلمة المرور الحالية.");
      return;
    }
    if (nxt !== cnf) {
      setErrorMsg("كلمة المرور الجديدة وتأكيدها غير متطابقين.");
      return;
    }

    setSubmitting(true);
    try {
      const changeRes = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: user.username,
          currentPassword: cur,
          newPassword: nxt,
        }),
      });
      const changeData = await changeRes.json().catch(() => ({}));
      if (!changeRes.ok) {
        throw new Error(changeData?.error || "تعذر تغيير كلمة المرور، يرجى التحقق من البيانات.");
      }

      const loginRes = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: user.username,
          password: nxt,
        }),
      });
      const loginData = await loginRes.json().catch(() => ({}));
      if (loginRes.ok && loginData?.token && loginData?.user) {
        login(loginData.token, loginData.user);
      } else {
        logout();
      }
    } catch (err: any) {
      setErrorMsg(err?.message || "حدث خطأ أثناء تحديث كلمة المرور.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-gradient-to-br from-slate-900 via-blue-950 to-slate-900 flex items-center justify-center p-4" dir="rtl">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden">
        <div className="bg-gradient-to-r from-amber-600 via-orange-600 to-amber-600 text-white px-6 py-5 flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-white/20 flex items-center justify-center shrink-0">
            <KeyRound className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="text-lg font-black leading-tight">تغيير كلمة المرور إلزامي</h1>
            <p className="text-xs text-amber-100 mt-0.5 font-medium">
              مرحباً {user.name || user.username} — يلزم تعيين كلمة مرور جديدة للمتابعة
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 font-semibold leading-relaxed">
            تم تفعيل خيار إلزام تغيير كلمة المرور لحسابك (<span className="font-mono font-bold">{user.username}</span>). يمكنك إدخال أي كلمة مرور من 6 أرقام أو أحرف على الأقل.
          </div>

          {errorMsg && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs text-red-700 font-bold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-slate-500" />
              كلمة المرور الحالية *
            </label>
            <div className="relative">
              <input
                type={showCurrent ? "text" : "password"}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="أدخل كلمة المرور الحالية"
                required
                className="w-full h-11 px-3 pl-10 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="button"
                onClick={() => setShowCurrent((v) => !v)}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                {showCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              كلمة المرور الجديدة (6 أرقام أو أحرف على الأقل) *
            </label>
            <div className="relative">
              <input
                type={showNew ? "text" : "password"}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="مثال: 123456"
                required
                minLength={6}
                className="w-full h-11 px-3 pl-10 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="button"
                onClick={() => setShowNew((v) => !v)}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              تأكيد كلمة المرور الجديدة *
            </label>
            <div className="relative">
              <input
                type={showConfirm ? "text" : "password"}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="أعد كتابة كلمة المرور الجديدة"
                required
                minLength={6}
                className="w-full h-11 px-3 pl-10 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
              <button
                type="button"
                onClick={() => setShowConfirm((v) => !v)}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="pt-2 flex flex-col gap-2">
            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white font-black text-sm shadow-md transition-colors cursor-pointer"
            >
              {submitting ? "جاري حفظ كلمة المرور والدخول..." : "اعتماد كلمة المرور الجديدة والدخول للنظام"}
            </button>

            <button
              type="button"
              onClick={logout}
              className="w-full h-10 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>تسجيل الخروج والعودة لشاشة الدخول</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ProtectedRoute({ children, requireAdmin = false, requireDeveloper = false }: { children: React.ReactNode; requireAdmin?: boolean; requireDeveloper?: boolean }) {
  const { user, isLoading } = useAuth();
  const [location, setLocation] = useLocation();
  const transitionPath = useContext(TransitionPathContext);

  const storedToken = getStoredToken();
  const currentPath = transitionPath || (typeof window !== "undefined" ? window.location.pathname : location) || "/";

  useEffect(() => {
    if (!storedToken && !isLoading) {
      setLocation("/login");
      return;
    }

    if (!isLoading && user && !user.must_change_password) {
      if (!computeRouteAccess(user, currentPath, requireAdmin, requireDeveloper)) {
        const fallbackRoute = getDefaultLandingRoute(user);
        const fallbackPath = fallbackRoute.split("?")[0];
        if (currentPath !== fallbackPath) {
          setLocation(fallbackRoute);
        }
      }
    }
  }, [user, isLoading, storedToken, requireAdmin, requireDeveloper, currentPath, setLocation]);

  if (!storedToken) {
    return <PageLoader message="جاري التوجيه إلى شاشة تسجيل الدخول..." />;
  }

  if (isLoading || !user) {
    return <PageLoader message="جاري التحقق من الصلاحيات وتجهيز بيئة العمل..." />;
  }

  if (user.must_change_password) {
    return <ForcePasswordChangeScreen user={user} />;
  }

  const hasAccess = computeRouteAccess(user, currentPath, requireAdmin, requireDeveloper);

  if (!hasAccess) {
    return <PageLoader message="جاري التحويل للصفحة المصرحة..." />;
  }

  return <>{children}</>;
}
