import React, { useState, useEffect, useCallback, useRef } from 'react';
import { ShieldCheck, CheckCircle2, RefreshCw } from 'lucide-react';
import { normalizeOtpDigits } from '../utils/authSecurity';
import { Skeleton } from './Skeleton';

interface RobotVerificationProps {
  isVerified: boolean;
  onVerify: (token: string) => void;
  onReset?: () => void;
  className?: string;
}

export const RobotVerification: React.FC<RobotVerificationProps> = ({
  isVerified,
  onVerify,
  onReset,
  className = ''
}) => {
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [svgMarkup, setSvgMarkup] = useState<string | null>(null);
  const [answer, setAnswer] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isVerifying, setIsVerifying] = useState(false);
  const [tokenTime, setTokenTime] = useState<string | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [interacted, setInteracted] = useState(false);
  const loadedAtRef = useRef<number>(0);
  const loadReqIdRef = useRef<number>(0);
  const isVerifyingRef = useRef(false);

  const loadChallenge = useCallback(async (preserveError = false) => {
    const reqId = ++loadReqIdRef.current;
    setIsLoading(true);
    if (!preserveError) setVerifyError(null);
    setAnswer('');
    setInteracted(false);
    try {
      const res = await fetch('/api/auth/bot-challenge', {
        method: 'GET',
        credentials: 'include',
        cache: 'no-store'
      });
      const data = await res.json().catch(() => ({}));
      if (loadReqIdRef.current !== reqId) return;
      if (!res.ok || !data?.challengeId || !data?.svg) {
        setChallengeId(null);
        setSvgMarkup(null);
        setVerifyError(data?.message || 'تعذر تحميل تحدي التحقق البشري حالياً.');
        return;
      }
      setChallengeId(String(data.challengeId));
      setSvgMarkup(String(data.svg));
      loadedAtRef.current = Date.now();
    } catch {
      if (loadReqIdRef.current !== reqId) return;
      setChallengeId(null);
      setSvgMarkup(null);
      setVerifyError('تعذر الاتصال بالخادم لتحميل التحقق البشري.');
    } finally {
      if (loadReqIdRef.current === reqId) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!isVerified) {
      isVerifyingRef.current = false;
      setIsVerifying(false);
      setTokenTime(null);
      setVerifyError(null);
      loadChallenge(false);
    }
  }, [isVerified, loadChallenge]);

  const handleVerify = async (e?: React.MouseEvent | React.KeyboardEvent) => {
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    if (isVerified || isVerifying || isVerifyingRef.current || isLoading) return;

    // Reject synthetic automated events or webdriver browsers locally
    if (e && 'nativeEvent' in e && e.nativeEvent && (e.nativeEvent as Event).isTrusted === false) {
      setVerifyError('تم رصد نقرة غير موثوقة.');
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.webdriver) {
      setVerifyError('تم حظر المتصفح الآلي.');
      return;
    }

    const cleanedAnswer = normalizeOtpDigits(answer).slice(0, 4);
    if (!cleanedAnswer) {
      setVerifyError('يرجى إدخال ناتج العملية الحسابية.');
      return;
    }
    if (!challengeId) {
      setVerifyError('يرجى تحديث تحدي التحقق والمحاولة مجدداً.');
      return;
    }

    const elapsedMs = Date.now() - loadedAtRef.current;
    if (!interacted || elapsedMs < 600) {
      setVerifyError('يرجى قراءة العملية وإدخال الإجابة يدوياً.');
      return;
    }

    isVerifyingRef.current = true;
    setIsVerifying(true);
    setVerifyError(null);

    try {
      const res = await fetch('/api/auth/verify-bot-challenge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          challengeId,
          answer: cleanedAnswer,
          elapsedMs,
          telemetry: {
            elapsedMs,
            interacted: true
          }
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.verified || !data?.botToken) {
        setVerifyError(data?.message || 'الإجابة غير صحيحة، تم تحميل تحدٍ جديد.');
        await loadChallenge(true);
        return;
      }

      const now = new Date();
      setTokenTime(now.toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      onVerify(String(data.botToken));
    } catch {
      setVerifyError('تعذر الاتصال بالخادم لإتمام التحقق الأمني.');
    } finally {
      isVerifyingRef.current = false;
      setIsVerifying(false);
    }
  };

  const handleResetClick = () => {
    if (isLoading || isVerifying || isVerifyingRef.current) return;
    setVerifyError(null);
    if (onReset) onReset();
    loadChallenge(false);
  };

  const svgDataUri = svgMarkup
    ? `data:image/svg+xml;utf8,${encodeURIComponent(svgMarkup)}`
    : null;

  return (
    <div
      className={`p-3 rounded-2xl border transition-all duration-300 select-none ${
        isVerified
          ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800/80 shadow-xs'
          : isVerifying
          ? 'bg-indigo-50/50 dark:bg-indigo-950/20 border-indigo-200 dark:border-indigo-800'
          : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
      } ${className}`}
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2 text-right">
          {isVerified ? (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : (
            <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          )}
          <div>
            <span
              className={`text-xs font-bold block ${
                isVerified
                  ? 'text-emerald-800 dark:text-emerald-300'
                  : 'text-slate-800 dark:text-slate-200'
              }`}
            >
              {isVerified
                ? 'تم التحقق البشري من الخادم'
                : 'تحقق أنك لست برنامج روبوت'}
            </span>
            <span className="text-[10px] text-slate-400 dark:text-slate-500 block leading-tight">
              {isVerified
                ? `رمز موثّق لمرة واحدة • ${tokenTime || ''}`
                : 'أدخل ناتج العملية الحسابية الظاهرة أدناه'}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={handleResetClick}
          disabled={isLoading || isVerifying}
          aria-label="تحديث التحدي"
          className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 transition disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {!isVerified && (
        <div className="flex items-center gap-2">
          <div className="bg-white dark:bg-slate-100 rounded-xl border border-slate-200 dark:border-slate-600 overflow-hidden h-[46px] flex items-center justify-center shrink-0 min-w-[140px] px-1">
            {svgDataUri ? (
              <img
                src={svgDataUri}
                alt="تحدي التحقق البشري"
                draggable={false}
                className="h-[42px] w-auto block"
              />
            ) : isLoading ? (
              <Skeleton className="h-[34px] w-[124px] rounded-lg bg-slate-200 dark:bg-slate-300" />
            ) : (
              <span className="text-[10px] text-slate-400 font-semibold px-2">
                غير متاح
              </span>
            )}
          </div>

          <input
            type="text"
            dir="ltr"
            inputMode="numeric"
            maxLength={6}
            value={answer}
            data-testid="bot-challenge-input"
            onChange={(e) => {
              setInteracted(true);
              setAnswer(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                handleVerify(e);
              }
            }}
            placeholder="الناتج"
            disabled={isLoading || isVerifying || !challengeId}
            className="w-20 h-[46px] px-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-center font-mono font-bold text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-none disabled:opacity-50"
          />

          <button
            type="button"
            data-testid="bot-challenge-verify-btn"
            onClick={handleVerify}
            disabled={isLoading || isVerifying || !challengeId}
            className="flex-1 h-[46px] px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-xs transition cursor-pointer"
          >
            {isVerifying ? 'جاري الفحص...' : 'تحقق'}
          </button>
        </div>
      )}

      {verifyError && (
        <p className="mt-2 text-[10px] font-bold text-rose-600 dark:text-rose-400 text-right">
          {verifyError}
        </p>
      )}
    </div>
  );
};
