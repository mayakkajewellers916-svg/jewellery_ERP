import React, { useState, useEffect } from 'react';
import { Sidebar } from './components/Sidebar';
import { ToastContainer } from './components/UIComponents';
import {
  ZoomIn,
  ZoomOut,
  Menu,
  Sun,
  Moon,
  FileText,
  ShoppingBag,
  CalendarCheck,
  Package,
  Building2,
  Grid,
  LogOut,
  ShieldCheck
} from 'lucide-react';
import { Login } from './pages/Login';
import { SalesBill } from './pages/SalesBill';
import { AllSales } from './pages/AllSales';
import { Layaway } from './pages/Layaway';
import { AdvanceBooking } from './pages/AdvanceBooking';
import { Inventory } from './pages/Inventory';
import { Customers } from './pages/Customers';
import { GoldExchange } from './pages/GoldExchange';
import { Users } from './pages/Users';
import { Parties } from './pages/Parties';
import { Girvi } from './pages/Girvi';
import { CustomerDeposits } from './pages/CustomerDeposits';
import { BalanceSheet } from './pages/BalanceSheet';
import { AuditorExport } from './pages/AuditorExport';
import { Settings } from './pages/Settings';
import { loadSettingsFromDB, useAppSettings } from './utils/appSettings';
import { getAnnualRenewalInfo } from './utils/renewalDate';
import {
  usePermissions,
  refreshSessionFromDB,
  writeActiveSession,
  canUserAccessModule,
  ActiveUserSession
} from './utils/permissions';

const MODULE_TITLES: Record<string, string> = {
  'sales-bill': 'Sales Bill',
  'all-sales': 'All Sales',
  layaway: 'Layaway Management',
  advance: 'Order Bookings',
  urd: 'URD (Old Gold)',
  'gold-exchange': 'URD (Old Gold)',
  inventory: 'Inventory',
  customers: 'Customers',
  parties: 'Parties / Suppliers',
  girvi: 'Girvi (Gold Loan)',
  deposits: 'Customer Savings',
  'balance-sheet': 'Balance Sheet & Day Book',
  auditor: 'Auditor Export',
  users: 'User Management',
  settings: 'Settings'
};

const App: React.FC = () => {
  const { settings, updateSettings } = useAppSettings();
  const renewalInfo = getAnnualRenewalInfo();
  const { session, isAdmin, isReadOnly, isCounterMode, canEditBills, canAccessModule } = usePermissions();

  const [hasEnteredApp, setHasEnteredApp] = useState(() => session.is_authenticated);
  const [showUnlockModal, setShowUnlockModal] = useState(false);
  const [activeModule, setActiveModule] = useState('sales-bill');
  const [zoomLevel, setZoomLevel] = useState(0.85);
  const [editingBillId, setEditingBillId] = useState<string | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  useEffect(() => {
    loadSettingsFromDB();
    refreshSessionFromDB();
  }, []);

  useEffect(() => {
    if (!canAccessModule(activeModule)) {
      const fallback = session.allowed_modules?.[0] || 'sales-bill';
      setActiveModule(canAccessModule(fallback) ? fallback : 'sales-bill');
    }
  }, [session, activeModule]);

  useEffect(() => {
    const handleResize = () => {
      const desktop = window.innerWidth >= 1024;
      setIsDesktop(desktop);
      if (desktop) setIsSidebarOpen(false);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const handleLogout = () => {
    writeActiveSession(null);
    setEditingBillId(null);
    setActiveModule('sales-bill');
    setHasEnteredApp(false);
    setIsSidebarOpen(false);
  };

  const handleLoginSuccess = (nextSession: ActiveUserSession) => {
    setShowUnlockModal(false);
    setHasEnteredApp(true);
    loadSettingsFromDB();
    if (!canUserAccessModule(activeModule, nextSession)) {
      setActiveModule(nextSession.allowed_modules?.[0] || 'sales-bill');
    }
  };

  const handleZoomIn = () => setZoomLevel(prev => Math.min(Number((prev + 0.05).toFixed(2)), 1.15));
  const handleZoomOut = () => setZoomLevel(prev => Math.max(Number((prev - 0.05).toFixed(2)), 0.55));
  const handleResetZoom = () => setZoomLevel(0.85);

  const handleEditSale = (billId: string) => {
    if (!canEditBills) return;
    setEditingBillId(billId);
    setActiveModule('sales-bill');
  };

  const navigateToModule = (module: string) => {
    if (!canAccessModule(module)) {
      if (isCounterMode) {
        setShowUnlockModal(true);
      }
      return;
    }
    if (module !== 'sales-bill') {
      setEditingBillId(null);
    }
    setActiveModule(module);
  };

  if (!hasEnteredApp) {
    return (
      <>
        <ToastContainer />
        <Login
          onLogin={handleLoginSuccess}
          onEnterCounterMode={() => {
            setActiveModule('sales-bill');
            setHasEnteredApp(true);
          }}
        />
      </>
    );
  }

  const mobileDockItems = [
    { id: 'sales-bill', label: 'Bill', icon: FileText },
    { id: 'advance', label: 'Orders', icon: CalendarCheck },
    { id: 'all-sales', label: 'Sales', icon: ShoppingBag },
    { id: 'inventory', label: 'Stock', icon: Package },
    { id: 'parties', label: 'Parties', icon: Building2 }
  ]
    .filter(it => canAccessModule(it.id))
    .slice(0, 4);

  return (
    <div className="app-print-shell flex min-h-[100dvh] bg-app-bg overflow-x-hidden relative">
      <div className="print:hidden">
        <ToastContainer />
      </div>

      {showUnlockModal && (
        <Login
          isModal
          onCloseModal={() => setShowUnlockModal(false)}
          onLogin={handleLoginSuccess}
        />
      )}

      <style>{`
        @media print {
          .print-hidden, .print\\:hidden, header, aside, nav, .zoom-controls { display: none !important; }
          html, body, #root, .app-print-shell, .min-h-screen, .no-print-zoom, .no-print-zoom > div, main {
            height: auto !important;
            min-height: 0 !important;
            max-height: none !important;
            overflow: visible !important;
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            width: 100% !important;
            display: block !important;
            position: static !important;
          }
          main {
            margin-left: 0 !important;
            padding: 0 !important;
            display: block !important;
            width: 100% !important;
          }
          .print-block {
            display: block !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          .no-print-zoom { zoom: 1 !important; transform: none !important; }
        }
      `}</style>

      <div className="print:hidden">
        <Sidebar
          onLogout={handleLogout}
          onOpenLogin={() => setShowUnlockModal(true)}
          activeModule={activeModule}
          setActiveModule={navigateToModule}
          session={session}
          isOpen={isSidebarOpen}
          onClose={() => setIsSidebarOpen(false)}
        />
      </div>

      {/* Main Content Area */}
      <main className="ml-0 lg:ml-64 print:ml-0 flex-1 min-h-[100dvh] lg:h-[100dvh] flex flex-col lg:overflow-hidden min-w-0 w-full">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-14 sm:h-16 bg-gradient-to-r from-white via-[#FFFDF9] to-gold-50/45 border-b border-gold-500/25 flex items-center justify-between px-3 sm:px-6 lg:px-8 shrink-0 print:hidden shadow-sm gap-2">
          <div className="flex items-center gap-2.5 sm:gap-4 lg:gap-5 min-w-0">
            <button
              type="button"
              onClick={() => setIsSidebarOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-xl bg-royal-900 text-gold-400 hover:bg-royal-800 transition-colors shadow-sm cursor-pointer shrink-0"
            >
              <Menu size={20} />
            </button>

            <h1 className="font-serif font-bold text-base sm:text-xl text-royal-900 tracking-tight flex items-center gap-2.5 truncate">
              <span className="w-1.5 h-5 sm:h-6 rounded-full bg-gradient-to-b from-gold-500 to-royal-700 inline-block shrink-0"></span>
              <span className="truncate">
                {MODULE_TITLES[activeModule] || activeModule.replace('-', ' ').toUpperCase()}
              </span>
            </h1>

            {/* Zoom Controls */}
            <div className="hidden lg:flex items-center bg-gold-50/80 rounded-lg p-1 gap-1 border border-gold-500/25 ml-2 shrink-0">
              <button
                onClick={handleZoomOut}
                className="p-1 hover:bg-white hover:shadow-sm rounded-md text-charcoal-700 hover:text-gold-600 transition-all cursor-pointer"
                title="Zoom Out"
              >
                <ZoomOut size={14} />
              </button>
              <div
                className="text-[11px] font-bold text-charcoal-700 px-2 cursor-pointer hover:text-gold-600 font-mono"
                onClick={handleResetZoom}
                title="Reset to 85%"
              >
                {Math.round(zoomLevel * 100)}%
              </div>
              <button
                onClick={handleZoomIn}
                className="p-1 hover:bg-white hover:shadow-sm rounded-md text-charcoal-700 hover:text-gold-600 transition-all cursor-pointer"
                title="Zoom In"
              >
                <ZoomIn size={14} />
              </button>
            </div>

            <span
              className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-royal-900 text-gold-400 font-mono text-[11px] font-bold tracking-wide shadow-xs shrink-0"
              title={`Annual renewal automatically rolls forward every 17 January (${renewalInfo.daysRemaining} days remaining)`}
            >
              Renewal: {renewalInfo.shortDate}
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-3.5 shrink-0">
            {isCounterMode ? (
              <button
                type="button"
                onClick={handleLogout}
                className="px-2.5 sm:px-3 py-1.5 rounded-xl bg-royal-900 hover:bg-royal-800 text-gold-400 border border-gold-500/40 text-[10px] sm:text-xs font-bold uppercase tracking-wider inline-flex items-center gap-1.5 shadow-sm cursor-pointer transition-all"
                title="Logout"
              >
                <LogOut size={13} className="text-gold-400 shrink-0" />
                <span>Logout</span>
              </button>
            ) : settings.show_staff_name ? (
              <span
                className={`hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                  isAdmin
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                    : isReadOnly
                    ? 'bg-amber-50 text-amber-800 border-amber-300'
                    : 'bg-blue-50 text-blue-800 border-blue-200'
                }`}
              >
                <ShieldCheck size={12} />
                {session.username}
              </span>
            ) : null}

            {/* Quick Dark / Light Theme Switch */}
            <button
              type="button"
              onClick={() => updateSettings({ theme_mode: settings.theme_mode === 'dark' ? 'light' : 'dark' })}
              title={settings.theme_mode === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="p-2 rounded-xl border border-gold-500/30 bg-gold-50/70 text-royal-900 hover:bg-gold-100 transition-all cursor-pointer"
            >
              {settings.theme_mode === 'dark' ? <Sun size={16} className="text-gold-500" /> : <Moon size={16} />}
            </button>

            <div className="text-right hidden md:block">
              <p className="text-xs font-bold text-royal-800 uppercase tracking-wider">{settings.shop_name}</p>
              <p className="text-[10px] text-charcoal-500 font-mono tracking-wide">
                Ph: {settings.phone}
              </p>
            </div>
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white p-1 flex items-center justify-center shadow-md border-2 border-gold-500/60 relative shrink-0">
              <img src="/logo.png" alt="MJ" className="w-full h-full object-contain" />
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-white ${
                  isAdmin ? 'bg-emerald-500' : isCounterMode ? 'bg-rose-500' : 'bg-amber-400'
                }`}
              ></span>
            </div>
          </div>
        </header>

        {/* Dynamic Content Container */}
        <div
          className="flex-1 min-h-0 lg:overflow-y-auto overflow-x-hidden bg-app-bg no-print-zoom pb-20 lg:pb-0"
          style={isDesktop ? ({ zoom: zoomLevel } as any) : undefined}
        >
          <div className="p-0 min-h-full lg:h-full">
            {activeModule === 'sales-bill' && canAccessModule('sales-bill') ? (
              <SalesBill billId={editingBillId || undefined} onClearEdit={() => setEditingBillId(null)} />
            ) : activeModule === 'all-sales' && canAccessModule('all-sales') ? (
              <AllSales onEdit={handleEditSale} />
            ) : activeModule === 'layaway' && canAccessModule('layaway') ? (
              <Layaway />
            ) : activeModule === 'advance' && canAccessModule('advance') ? (
              <AdvanceBooking />
            ) : (activeModule === 'urd' || activeModule === 'gold-exchange') && canAccessModule('urd') ? (
              <GoldExchange />
            ) : activeModule === 'inventory' && canAccessModule('inventory') ? (
              <Inventory />
            ) : activeModule === 'customers' && canAccessModule('customers') ? (
              <Customers />
            ) : activeModule === 'parties' && canAccessModule('parties') ? (
              <Parties />
            ) : activeModule === 'girvi' && canAccessModule('girvi') ? (
              <Girvi />
            ) : activeModule === 'deposits' && canAccessModule('deposits') ? (
              <CustomerDeposits />
            ) : activeModule === 'balance-sheet' && canAccessModule('balance-sheet') ? (
              <BalanceSheet />
            ) : activeModule === 'auditor' && canAccessModule('auditor') ? (
              <AuditorExport />
            ) : activeModule === 'users' && isAdmin ? (
              <Users />
            ) : activeModule === 'settings' && canAccessModule('settings') ? (
              <Settings />
            ) : (
              <SalesBill />
            )}
          </div>
        </div>

        {/* Mobile Bottom Navigation Dock */}
        <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-royal-900 border-t border-gold-400/40 px-1.5 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] flex items-center justify-around shadow-2xl print:hidden">
          {mobileDockItems.map(item => {
            const Icon = item.icon;
            const active = activeModule === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateToModule(item.id)}
                className={`flex flex-col items-center justify-center px-2.5 py-1 rounded-xl transition-all cursor-pointer min-w-[54px] ${
                  active ? 'bg-gold-400/20 text-gold-400' : 'text-white/90 hover:text-gold-300'
                }`}
              >
                <Icon size={18} className={active ? 'text-gold-400' : 'text-emerald-200'} />
                <span className={`text-[10px] font-bold mt-0.5 tracking-wide ${active ? 'text-gold-400' : 'text-white/90'}`}>{item.label}</span>
              </button>
            );
          })}
          {isCounterMode ? (
            <button
              type="button"
              onClick={handleLogout}
              className="flex flex-col items-center justify-center px-2.5 py-1 rounded-xl text-gold-400 hover:bg-gold-400/15 cursor-pointer min-w-[54px]"
            >
              <LogOut size={18} className="text-gold-400" />
              <span className="text-[10px] font-bold mt-0.5 tracking-wide text-gold-400">Logout</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setIsSidebarOpen(true)}
              className="flex flex-col items-center justify-center px-2.5 py-1 rounded-xl text-white/90 hover:text-gold-300 cursor-pointer min-w-[54px]"
            >
              <Grid size={18} className="text-emerald-200" />
              <span className="text-[10px] font-bold mt-0.5 tracking-wide text-white/90">More</span>
            </button>
          )}
        </nav>
      </main>
    </div>
  );
};

export default App;
