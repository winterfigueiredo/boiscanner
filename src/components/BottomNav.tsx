import { History, LayoutDashboard, Video } from 'lucide-react';

export type AppScreen =
  | 'dashboard'
  | 'camera'
  | 'virtual-line'
  | 'results'
  | 'history'
  | 'model';

interface BottomNavProps {
  active: AppScreen;
  onNavigate: (screen: AppScreen) => void;
}

export function BottomNav({ active, onNavigate }: BottomNavProps) {
  return (
    <nav
      aria-label="Navegação principal"
      className="fixed bottom-0 left-1/2 z-30 grid w-full max-w-[430px] -translate-x-1/2 grid-cols-3 gap-2 border-t border-light-outline-variant bg-light-surface-container-lowest px-4 py-2"
    >
      <button
        type="button"
        onClick={() => onNavigate('dashboard')}
        aria-current={active === 'dashboard' ? 'page' : undefined}
        className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-[12px] transition-colors ${
          active === 'dashboard'
            ? 'text-light-primary'
            : 'text-light-on-surface-variant hover:text-light-on-surface'
        }`}
      >
        <LayoutDashboard className="h-[22px] w-[22px]" />
        <span className="text-[12px] font-semibold leading-[14px]">
          Dashboard
        </span>
      </button>

      <button
        type="button"
        onClick={() => onNavigate('camera')}
        className="flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-[12px] bg-light-primary text-light-on-primary transition-colors hover:bg-light-secondary active:scale-[0.98]"
      >
        <Video className="h-[22px] w-[22px]" />
        <span className="text-[12px] font-semibold leading-[14px]">Câmera</span>
      </button>

      <button
        type="button"
        onClick={() => onNavigate('history')}
        aria-current={active === 'history' ? 'page' : undefined}
        className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-[12px] transition-colors ${
          active === 'history'
            ? 'text-light-primary'
            : 'text-light-on-surface-variant hover:text-light-on-surface'
        }`}
      >
        <History className="h-[22px] w-[22px]" />
        <span className="text-[12px] font-semibold leading-[14px]">
          Histórico
        </span>
      </button>
    </nav>
  );
}
