import React from 'react';
import {
  FileText,
  ShoppingBag,
  Clock,
  CalendarCheck,
  Package,
  Users,
  UserCog,
  Repeat,
  LogOut,
  X,
  Building2,
  Wallet,
  Landmark,
  FileCheck2,
  Settings,
  ShieldCheck
} from 'lucide-react';
import { Logo } from './UIComponents';
import { useAppSettings } from '../utils/appSettings';
import { ActiveUserSession, canUserAccessModule, COUNTER_GUEST_SESSION } from '../utils/permissions';
import { getAnnualRenewalInfo } from '../utils/renewalDate';

interface SidebarProps {
  onLogout: () => void;
  onOpenLogin?: () => void;
  activeModule: string;
  setActiveModule: (module: string) => void;
  session?: ActiveUserSession;
  isOpen?: boolean;
  onClose?: () => void;
}

const NAV_GROUPS = [
  {
    title: 'Billing & Orders',
    items: [
      { id: 'sales-bill', label: 'Sales Bill', icon: FileText },
      { id: 'all-sales', label: 'All Sales', icon: ShoppingBag },
      { id: 'layaway', label: 'Layaway', icon: Clock },
      { id: 'advance', label: 'Order Booking', icon: CalendarCheck },
      { id: 'urd', label: 'URD (Old Gold)', icon: Repeat }
    ]
  },
  {
    title: 'Stock, Clients & Girvi',
    items: [
      { id: 'inventory', label: 'Inventory', icon: Package },
      { id: 'customers', label: 'Customers', icon: Users },
      { id: 'parties', label: 'Parties / Suppliers', icon: Building2 },
      { id: 'girvi', label: 'Girvi (Gold Loan)', icon: ShieldCheck },
      { id: 'deposits', label: 'Customer Savings', icon: Wallet }
    ]
  },
  {
    title: 'Finance & Admin',
    items: [
      { id: 'balance-sheet', label: 'Balance Sheet & Day Book', icon: Landmark },
      { id: 'auditor', label: 'Auditor Export', icon: FileCheck2 },
      { id: 'users', label: 'User Management', icon: UserCog },
      { id: 'settings', label: 'Settings', icon: Settings }
    ]
  }
];

export const Sidebar: React.FC<SidebarProps> = ({
  onLogout,
  activeModule,
  setActiveModule,
  session = COUNTER_GUEST_SESSION,
  isOpen = false,
  onClose
}) => {
  const { settings } = useAppSettings();
  const renewalInfo = getAnnualRenewalInfo();
  const isCounterMode = !session.is_authenticated || session.role === 'counter';

  const canSee = (id: string) => canUserAccessModule(id, session);

  const handleSelect = (id: string) => {
    setActiveModule(id);
    if (onClose) onClose();
  };

  return (
    <>
      {isOpen && (
        <div
          onClick={onClose}
          className="fixed inset-0 bg-black/60 backdrop-blur-[2px] z-40 lg:hidden print:hidden transition-opacity"
        />
      )}

      <aside
        className={`
          w-64 h-[100dvh] sidebar-royal-gradient border-r border-royal-800/80
          flex flex-col fixed left-0 top-0 z-50 text-white print:hidden shadow-luxury
          transition-transform duration-200 ease-out
          ${isOpen ? 'translate-x-0' : '-translate-x-full'} lg:translate-x-0
        `}
      >
        <div className="h-20 flex items-center px-4 gap-3 border-b border-gold-500/20 bg-gradient-to-b from-royal-800/50 to-transparent relative shrink-0">
          <Logo light />
          <div className="min-w-0">
            <p className="font-serif font-bold text-sm tracking-wide text-gold-300 leading-tight truncate">
              {settings.shop_name}
            </p>
            <p className="text-[10px] text-emerald-100/80 font-medium tracking-wider uppercase truncate">
              Fine Jewellery ERP
            </p>
          </div>
          {onClose && (
            <button
              onClick={onClose}
              aria-label="Close navigation menu"
              className="lg:hidden absolute right-3 top-3 p-2 rounded-lg text-stone-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X size={18} />
            </button>
          )}
        </div>

        <nav className="flex-1 py-3 px-3 overflow-y-auto space-y-4">
          {NAV_GROUPS.map(group => {
            const visibleItems = group.items.filter(item => canSee(item.id));
            if (visibleItems.length === 0) return null;

            return (
              <div key={group.title} className="space-y-1">
                <p className="px-3 text-[10px] font-bold uppercase tracking-[0.18em] text-gold-300">
                  {group.title}
                </p>
                {visibleItems.map(item => {
                  const isActive = activeModule === item.id;
                  const Icon = item.icon;

                  return (
                    <button
                      key={item.id}
                      onClick={() => handleSelect(item.id)}
                      className={`
                        w-full flex items-center px-3.5 py-2.5 text-xs transition-all duration-200 relative rounded-lg cursor-pointer
                        ${
                          isActive
                            ? 'bg-gold-400/20 text-gold-300 font-bold border-l-4 border-gold-400 shadow-sm'
                            : 'text-white/90 hover:text-white hover:bg-white/10 font-medium'
                        }
                      `}
                    >
                      <Icon
                        size={17}
                        className={`mr-3 transition-colors duration-200 shrink-0 ${
                          isActive ? 'text-gold-400 scale-110' : 'text-emerald-200'
                        }`}
                      />
                      <span className={isActive ? 'font-bold tracking-wide text-gold-300 truncate' : 'font-medium text-white/95 truncate'}>
                        {item.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="px-4 py-3 border-t border-gold-500/20 bg-black/25 shrink-0">
          {!isCounterMode && settings.show_staff_name && (
            <div className="text-[10px] text-emerald-300 font-bold uppercase text-center mb-1 truncate">
              {session.username}
            </div>
          )}
          <div className="text-[10px] text-gold-300 font-mono font-semibold text-center mb-0.5 tracking-wider truncate">
            GSTIN: {settings.gstin}
          </div>
          <div className="text-[10px] text-emerald-100 font-mono text-center mb-1.5 truncate">
            {settings.phone}
          </div>
          <div
            className="text-[10px] text-gold-400 font-mono font-bold text-center mb-2 py-1 px-2 rounded bg-white/10 border border-gold-400/30 tracking-wider"
            title={`Auto-renews every year on 17 Jan (${renewalInfo.daysRemaining} days left)`}
          >
            Renewal Date: {renewalInfo.shortDate}
          </div>
          <button
            onClick={() => {
              if (onClose) onClose();
              onLogout();
            }}
            className="flex items-center justify-center text-white hover:text-rose-200 bg-white/10 hover:bg-rose-500/25 transition-all duration-200 text-xs font-bold uppercase tracking-wider w-full px-3 py-2 rounded-lg cursor-pointer"
          >
            <LogOut size={15} className="mr-2" />
            Logout System
          </button>
        </div>
      </aside>
    </>
  );
};
