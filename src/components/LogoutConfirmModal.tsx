import React, { useEffect } from 'react';
import { LogOut, X } from 'lucide-react';

interface LogoutConfirmModalProps {
  isOpen: boolean;
  userName: string;
  isLoading?: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export const LogoutConfirmModal: React.FC<LogoutConfirmModalProps> = ({
  isOpen,
  userName,
  isLoading = false,
  onClose,
  onConfirm
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isLoading) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isLoading, onClose]);

  if (!isOpen) return null;

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="logout-confirm-title"
      data-testid="logout-confirm-modal"
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fadeIn"
      onClick={() => {
        if (!isLoading) onClose();
      }}
    >
      <div
        className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-2xl relative"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          data-testid="logout-confirm-close-btn"
          aria-label="إغلاق"
          disabled={isLoading}
          onClick={onClose}
          className="absolute top-4 left-4 p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-50 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex flex-col items-center text-center">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 flex items-center justify-center text-rose-600 dark:text-rose-400 mb-3">
            <LogOut className="w-5 h-5" />
          </div>

          <h3
            id="logout-confirm-title"
            className="text-base font-black text-slate-900 dark:text-white mb-1.5"
          >
            تأكيد تسجيل الخروج
          </h3>

          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed mb-5">
            هل أنت متأكد أنك تريد تسجيل الخروج من حساب{' '}
            <strong
              data-testid="logout-confirm-username"
              className="text-slate-800 dark:text-slate-200 font-bold"
            >
              {userName || 'الحساب الحالي'}
            </strong>
            ؟
          </p>

          <div className="flex items-center gap-2.5 w-full">
            <button
              type="button"
              data-testid="cancel-logout-btn"
              disabled={isLoading}
              onClick={onClose}
              className="flex-1 py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition disabled:opacity-50 cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="button"
              data-testid="confirm-logout-btn"
              disabled={isLoading}
              onClick={onConfirm}
              className="flex-1 py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-md shadow-rose-500/20 transition disabled:opacity-50 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{isLoading ? 'جاري الخروج...' : 'تأكيد تسجيل الخروج'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
