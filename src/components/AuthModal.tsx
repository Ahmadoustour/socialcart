import React, { useState, useEffect, useRef } from 'react';
import { 
  X, 
  LogIn, 
  UserPlus, 
  Mail, 
  Lock, 
  User as UserIcon, 
  ShieldCheck, 
  CheckCircle2, 
  AlertCircle,
  Eye,
  EyeOff,
  Sparkles,
  ArrowRight
} from 'lucide-react';
import { User } from '../types';
import { auth, googleProvider } from '../lib/firebase';
import { saveRemoteUser, isFirebaseReady } from '../services/dataService';
import { RobotVerification } from './RobotVerification';
import { Skeleton } from './Skeleton';
import { CooldownStorage, canonicalizeEmail, fetchWith502Retry, normalizeOtpDigits, validateEmailFormat, validatePasswordStrength, validateUsernameFormat } from '../utils/authSecurity';
import { 
  signInWithPopup, 
  signInWithEmailAndPassword, 
  createUserWithEmailAndPassword,
  updateProfile,
  signOut
} from 'firebase/auth';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLoginSuccess: (user: User) => void;
  initialMode?: 'login' | 'register';
  registeredUsernames?: string[];
  registeredEmails?: string[];
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  onLoginSuccess,
  initialMode = 'login',
  registeredUsernames = [],
  registeredEmails = []
}) => {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  
  // Login fields
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Register fields
  const [regDisplayName, setRegDisplayName] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);

  // Feedback states
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Security: Brute-Force Rate Limiting State
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [isLockedOut, setIsLockedOut] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRobotVerified, setIsRobotVerified] = useState(false);
  const [botToken, setBotToken] = useState<string | null>(null);
  const [honeypot, setHoneypot] = useState('');
  const [handshakeToken, setHandshakeToken] = useState<string | null>(null);
  const isSubmittingRef = useRef(false);
  const googleSignInRef = useRef(false);
  const handshakeCacheRef = useRef<{ token: string; fetchedAt: number } | null>(null);
  const availabilityCacheRef = useRef<Map<string, boolean>>(new Map());

  // OTP-verified registration state
  const [regStep, setRegStep] = useState<'form' | 'otp'>('form');
  const [regOtp, setRegOtp] = useState('');
  const [regDevCode, setRegDevCode] = useState<string | null>(null);
  const [regPendingEmail, setRegPendingEmail] = useState('');
  const [regResendCooldown, setRegResendCooldown] = useState(0);
  const [antiSpamRemaining, setAntiSpamRemaining] = useState(0);
  const [usernameCheckStatus, setUsernameCheckStatus] = useState<'idle' | 'checking' | 'available' | 'taken'>('idle');

  // 2FA login challenge state
  const [requiresLogin2FA, setRequiresLogin2FA] = useState(false);
  const [loginTotpCode, setLoginTotpCode] = useState('');

  // Inline Forgot Password OTP state
  const [isResetMode, setIsResetMode] = useState(false);
  const [resetStep, setResetStep] = useState<'email' | 'otp'>('email');
  const [resetEmail, setResetEmail] = useState('');
  const [resetOtp, setResetOtp] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [resetTotpCode, setResetTotpCode] = useState('');
  const [resetRequires2FA, setResetRequires2FA] = useState(false);
  const [resetDevCode, setResetDevCode] = useState<string | null>(null);

  useEffect(() => {
    if (regResendCooldown <= 0) return;
    const t = setTimeout(() => {
      const rem = CooldownStorage.getRemainingSeconds('reg_otp_resend');
      setRegResendCooldown(rem > 0 ? rem : 0);
    }, 1000);
    return () => clearTimeout(t);
  }, [regResendCooldown]);

  useEffect(() => {
    if (antiSpamRemaining <= 0) return;
    const t = setTimeout(() => {
      const rem = CooldownStorage.getRemainingSeconds('anti_spam_reg_lookup');
      setAntiSpamRemaining(rem > 0 ? rem : 0);
    }, 1000);
    return () => clearTimeout(t);
  }, [antiSpamRemaining]);

  const formatCooldown = (secs: number) => {
    const safe = Math.max(0, Math.floor(secs));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setLoginIdentifier('');
      setLoginPassword('');
      setRegDisplayName('');
      setRegUsername('');
      setRegEmail('');
      setRegPassword('');
      setRegConfirmPassword('');
      setRegStep('form');
      setRegOtp('');
      setRegDevCode(null);
      setRegPendingEmail('');
      setRegResendCooldown(CooldownStorage.getRemainingSeconds('reg_otp_resend'));
      setAntiSpamRemaining(CooldownStorage.getRemainingSeconds('anti_spam_reg_lookup'));
      setUsernameCheckStatus('idle');
      setErrorMsg(null);
      setSuccessMsg(null);
      setIsSubmitting(false);
      isSubmittingRef.current = false;
      googleSignInRef.current = false;
      availabilityCacheRef.current.clear();
      setIsRobotVerified(false);
      setBotToken(null);
      setHoneypot('');
      setRequiresLogin2FA(false);
      setLoginTotpCode('');
      setIsResetMode(false);
      setResetStep('email');
      setResetEmail('');
      setResetOtp('');
      setResetNewPassword('');
      setResetConfirmPassword('');
      setResetTotpCode('');
      setResetRequires2FA(false);
      setResetDevCode(null);
    }
  }, [isOpen, initialMode]);

  useEffect(() => {
    if (!isOpen || mode !== 'register') return;
    setAntiSpamRemaining(CooldownStorage.getRemainingSeconds('anti_spam_reg_lookup'));
    const cached = handshakeCacheRef.current;
    if (cached && cached.token && Date.now() - cached.fetchedAt < 2 * 60 * 1000) {
      setHandshakeToken(cached.token);
      return;
    }
    let cancelled = false;
    const ac = new AbortController();
    fetch('/api/auth/handshake', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      signal: ac.signal
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        if (!cancelled && typeof data?.handshakeToken === 'string') {
          handshakeCacheRef.current = { token: data.handshakeToken, fetchedAt: Date.now() };
          setHandshakeToken(data.handshakeToken);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      ac.abort();
    };
  }, [isOpen, mode]);

  // Debounced (1s) server availability check for registration username + anti-spam tracking (1.13 / 1.52)
  useEffect(() => {
    if (!isOpen || mode !== 'register' || regStep !== 'form') return;
    const rawUsername = regUsername.trim();
    if (rawUsername.length < 3 || !/^[a-zA-Z0-9_.]+$/.test(rawUsername)) {
      setUsernameCheckStatus('idle');
      return;
    }
    const cleanUsername = rawUsername.toLowerCase();
    if (CooldownStorage.getRemainingSeconds('anti_spam_reg_lookup') > 0) {
      setAntiSpamRemaining(CooldownStorage.getRemainingSeconds('anti_spam_reg_lookup'));
      return;
    }
    if (availabilityCacheRef.current.has(cleanUsername)) {
      setUsernameCheckStatus(availabilityCacheRef.current.get(cleanUsername) ? 'taken' : 'available');
      return;
    }
    if (!handshakeToken || (typeof navigator !== 'undefined' && !navigator.onLine)) return;

    let cancelled = false;
    let ac: AbortController | null = null;
    const timer = setTimeout(async () => {
      ac = new AbortController();
      setUsernameCheckStatus('checking');
      try {
        const res = await fetch(
          `/api/auth/check-availability?username=${encodeURIComponent(cleanUsername)}`,
          { headers: { 'x-handshake-token': handshakeToken }, credentials: 'include', signal: ac.signal }
        );
        if (cancelled) return;
        if (!res.ok) {
          setUsernameCheckStatus('idle');
          return;
        }
        const data = await res.json().catch(() => ({}));
        if (data?.usernameTaken) {
          availabilityCacheRef.current.set(cleanUsername, true);
          setUsernameCheckStatus('taken');
          const spam = CooldownStorage.recordFailedUsernameAttempt('reg_lookup');
          if (spam.locked) {
            setAntiSpamRemaining(spam.remainingSeconds);
            setErrorMsg(`تم تفعيل قفل مكافحة السبام مؤقتاً بعد 7 محاولات متكررة. يرجى الانتظار ${formatCooldown(spam.remainingSeconds)}.`);
          }
        } else {
          availabilityCacheRef.current.set(cleanUsername, false);
          setUsernameCheckStatus('available');
        }
      } catch {
        if (!cancelled) setUsernameCheckStatus('idle');
      }
    }, 1000);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (ac) ac.abort();
    };
  }, [regUsername, isOpen, mode, regStep, handshakeToken]);

  if (!isOpen) return null;

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isSubmittingRef.current) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setErrorMsg('لا يوجد اتصال بالإنترنت حالياً. يرجى الاتصال بالشبكة للمتابعة.');
      return;
    }

    if (isLockedOut) {
      setErrorMsg('⚠️ تم تجميد تسجيل الدخول مؤقتاً لحماية الحساب من محاولات التخمين المتكررة. يرجى المحاولة لاحقاً.');
      return;
    }

    if (!isRobotVerified) {
      setErrorMsg('🛡️ يرجى تأكيد أنك لست برنامج روبوت (حدد المربع أدناه) للمتابعة.');
      return;
    }

    const identifier = loginIdentifier.trim();
    if (!identifier) {
      setErrorMsg('يرجى إدخال البريد الإلكتروني أو اسم المستخدم.');
      return;
    }
    if (!loginPassword) {
      setErrorMsg('يرجى إدخال كلمة المرور.');
      return;
    }
    if (requiresLogin2FA && !loginTotpCode.trim()) {
      setErrorMsg('يرجى إدخال رمز التحقق الثنائي (6 أرقام) أو رمز الاسترداد الاحتياطي.');
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);

    const stripClientPassword = (u: User): User => {
      const { password: _pw, ...safe } = u;
      return safe;
    };

    const cacheSafeUserLocally = (safeUser: User) => {
      try {
        const savedUsersStr = localStorage.getItem('socialcart_registered_users');
        const savedUsers: User[] = savedUsersStr ? JSON.parse(savedUsersStr) : [];
        const matchIdx = savedUsers.findIndex(
          u => u.id === safeUser.id || (u.email && safeUser.email && canonicalizeEmail(u.email) === canonicalizeEmail(safeUser.email))
        );
        if (matchIdx >= 0) {
          savedUsers[matchIdx] = stripClientPassword({ ...savedUsers[matchIdx], ...safeUser });
        } else {
          savedUsers.push(stripClientPassword(safeUser));
        }
        localStorage.setItem('socialcart_registered_users', JSON.stringify(savedUsers));
      } catch {}
    };

    try {
      // 1. Primary authentication on server (scrypt verification + HttpOnly session cookie)
      const loginPayload: Record<string, string> = {
        identifier,
        password: loginPassword,
        fax_number: honeypot
      };
      if (requiresLogin2FA && loginTotpCode.trim()) {
        loginPayload.totpCode = loginTotpCode.trim();
      }
      const { response: loginRes, isGatewayHtmlError, userMessage } = await fetchWith502Retry('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(loginPayload)
      });
      if (isGatewayHtmlError) {
        setErrorMsg(userMessage || 'الخدمة غير متاحة مؤقتاً. يرجى المحاولة بعد لحظات.');
        return;
      }
      const loginData = await loginRes.json().catch(() => ({}));

      if (loginData?.requires2FA) {
        setRequiresLogin2FA(true);
        setErrorMsg(loginData?.message || 'يرجى إدخال رمز التحقق الثنائي (2FA) أو أحد رموز الاسترداد الاحتياطية.');
        return;
      }

      if (loginRes.ok && loginData?.user) {
        const safeUser = stripClientPassword(loginData.user as User);
        cacheSafeUserLocally(safeUser);
        CooldownStorage.resetFailedUsernameAttempts('reg_lookup');

        // Best-effort Firebase Auth sync in background when configured
        if (isFirebaseReady() && safeUser.email) {
          signInWithEmailAndPassword(auth, safeUser.email, loginPassword).catch(() => {});
        }

        setFailedAttempts(0);
        setAntiSpamRemaining(0);
        setRequiresLogin2FA(false);
        setLoginTotpCode('');
        setSuccessMsg(`أهلاً بك مجدداً يا ${safeUser.displayName}! تم تسجيل الدخول بنجاح 🛡️`);
        setTimeout(() => {
          onLoginSuccess(safeUser);
          onClose();
          setSuccessMsg(null);
        }, 300);
        return;
      }

      if (loginRes.status === 429) {
        setIsLockedOut(true);
        setErrorMsg(loginData?.message || '🛡️ تم قفل تسجيل الدخول مؤقتاً بعد محاولات خاطئة متتالية. يرجى المحاولة لاحقاً.');
        const retryMs = Math.min(Math.max(Number(loginData?.retryAfter || 60), 5), 600) * 1000;
        setTimeout(() => {
          setIsLockedOut(false);
          setFailedAttempts(0);
        }, retryMs);
        return;
      }

      if (loginRes.status === 403) {
        setErrorMsg(loginData?.message || 'تم حظر الطلب لاشتباه نشاط غير طبيعي.');
        return;
      }

      // 2. If server returned 401 and Firebase is configured, allow legacy Firebase-only accounts
      if (isFirebaseReady()) {
        let emailToAuth = identifier;
        if (!identifier.includes('@')) {
          try {
            const savedUsersStr = localStorage.getItem('socialcart_registered_users');
            const savedUsers: User[] = savedUsersStr ? JSON.parse(savedUsersStr) : [];
            const userMatch = /^[a-zA-Z0-9_.]+$/.test(identifier)
              ? savedUsers.find(u => u.username && /^[a-zA-Z0-9_.]+$/.test(u.username) && u.username.toLowerCase() === identifier.toLowerCase())
              : undefined;
            if (userMatch?.email) emailToAuth = userMatch.email;
          } catch {}
        }

        try {
          const userCredential = await signInWithEmailAndPassword(auth, emailToAuth, loginPassword);
          const fbUser = userCredential.user;
          const rawFbFallback = (fbUser.displayName || fbUser.email?.split('@')[0] || '')
            .normalize('NFKC')
            .toLowerCase()
            .replace(/\s+/g, '_')
            .replace(/[^a-z0-9_]/g, '')
            .replace(/__+/g, '_')
            .replace(/^_+|_+$/g, '');
          const fallbackUsername = rawFbFallback.length >= 3 && /^[a-z0-9]/.test(rawFbFallback) && rawFbFallback !== 'user'
            ? rawFbFallback.slice(0, 25)
            : `member_${fbUser.uid.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 8) || 'acc'}`;
          const appUser: User = {
            id: fbUser.uid,
            username: fallbackUsername,
            displayName: fbUser.displayName || fbUser.email?.split('@')[0] || 'مستخدم مسجل',
            email: fbUser.email || emailToAuth,
            avatar: fbUser.photoURL || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80',
            bio: 'عضو في منصة سوشيال كارت.',
            joinedDate: 'سبتمبر 2026',
            isVerifiedSeller: false,
            sellerRating: 0,
            sellerReviewsCount: 0,
            totalSales: 0,
            trustScore: 100,
            isEmailVerified: Boolean(fbUser.emailVerified),
            hasPassword: true,
            twoFactorEnabled: false
          };

          // Sync safe profile + adopt canonical server UUID
          const syncedUser = await saveRemoteUser(appUser);
          const finalAppUser: User = syncedUser?.id ? { ...appUser, ...syncedUser, id: syncedUser.id } : appUser;
          cacheSafeUserLocally(finalAppUser);

          setFailedAttempts(0);
          setSuccessMsg(`أهلاً بك مجدداً يا ${finalAppUser.displayName}! تم تسجيل الدخول بنجاح 🛡️`);
          setTimeout(() => {
            onLoginSuccess(finalAppUser);
            onClose();
            setSuccessMsg(null);
          }, 300);
          return;
        } catch (fbErr: any) {
          console.warn('Firebase Email sign-in:', fbErr?.code || fbErr);
        }
      }

      const nextAttempts = failedAttempts + 1;
      setFailedAttempts(nextAttempts);

      if (nextAttempts >= 5) {
        setIsLockedOut(true);
        setErrorMsg('🛡️ تم قفل تسجيل الدخول مؤقتاً بعد 5 محاولات خاطئة متتالية تفعيلاً لسياسة الأمان.');
        setTimeout(() => {
          setIsLockedOut(false);
          setFailedAttempts(0);
        }, 60000);
        return;
      }

      setErrorMsg(loginData?.message || `بيانات تسجيل الدخول غير صحيحة. متبقي لديك (${5 - nextAttempts}) محاولات.`);
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم للتحقق من بيانات الدخول. يرجى المحاولة مرة أخرى.');
    } finally {
      setIsSubmitting(false);
      isSubmittingRef.current = false;
    }
  };

  const handleGoogleSignIn = async () => {
    if (googleSignInRef.current || isSubmittingRef.current) return;
    googleSignInRef.current = true;
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const fbUser = result.user;

      const savedUsersStr = localStorage.getItem('socialcart_registered_users');
      const savedUsers: User[] = savedUsersStr ? JSON.parse(savedUsersStr) : [];
      const userMatch = savedUsers.find(u => 
        u.id === fbUser.uid || 
        (u.email && fbUser.email && canonicalizeEmail(u.email) === canonicalizeEmail(fbUser.email))
      );

      const rawGoogleFallback = (fbUser.displayName || fbUser.email?.split('@')[0] || '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/\s+/g, '_')
        .replace(/[^a-z0-9_]/g, '')
        .replace(/__+/g, '_')
        .replace(/^_+|_+$/g, '');
      const safeGoogleUsername = rawGoogleFallback.length >= 3 && /^[a-z0-9]/.test(rawGoogleFallback) && rawGoogleFallback !== 'user'
        ? rawGoogleFallback.slice(0, 25)
        : `member_${fbUser.uid.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 8) || 'acc'}`;

      const appUser: User = {
        id: fbUser.uid,
        username: userMatch?.username || safeGoogleUsername,
        displayName: userMatch?.displayName || fbUser.displayName || 'مستخدم جوجل',
        email: fbUser.email || userMatch?.email || 'user@example.com',
        avatar: userMatch?.avatar || fbUser.photoURL || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80',
        bio: userMatch?.bio !== undefined ? userMatch.bio : 'عضو في منصة سوشيال كارت.',
        savedCard: userMatch?.savedCard,
        joinedDate: userMatch?.joinedDate || 'سبتمبر 2026',
        isVerifiedSeller: userMatch?.isVerifiedSeller ?? false,
        sellerRating: userMatch?.sellerRating ?? 0,
        sellerReviewsCount: userMatch?.sellerReviewsCount ?? 0,
        totalSales: userMatch?.totalSales ?? 0,
        trustScore: userMatch?.trustScore ?? 100,
        isEmailVerified: fbUser.emailVerified ?? userMatch?.isEmailVerified ?? false,
        twoFactorEnabled: userMatch?.twoFactorEnabled ?? false
      };

      const { password: _ignorePw, ...safeAppUser } = appUser;
      const syncedUser = await saveRemoteUser(safeAppUser);
      const finalGoogleUser: User = syncedUser?.id ? { ...safeAppUser, ...syncedUser, id: syncedUser.id } : safeAppUser;
      const matchIdx = savedUsers.findIndex(u => u.id === finalGoogleUser.id || (u.email && finalGoogleUser.email && canonicalizeEmail(u.email) === canonicalizeEmail(finalGoogleUser.email)));
      if (matchIdx >= 0) {
        const { password: _oldPw, ...existingSafe } = savedUsers[matchIdx];
        savedUsers[matchIdx] = { ...existingSafe, ...finalGoogleUser };
      } else {
        savedUsers.push(finalGoogleUser);
      }
      localStorage.setItem('socialcart_registered_users', JSON.stringify(savedUsers));

      setSuccessMsg(`أهلاً بك يا ${finalGoogleUser.displayName}! تم تسجيل الدخول عبر Google بنجاح 🛡️`);
      setTimeout(() => {
        onLoginSuccess(finalGoogleUser);
        onClose();
        setSuccessMsg(null);
      }, 700);
    } catch (err: any) {
      console.warn('Firebase Google Auth error:', err);
      if (err.code === 'auth/popup-closed-by-user') {
        setErrorMsg('تم إغلاق نافذة تسجيل الدخول من قِبلك.');
      } else if (err.code === 'auth/unauthorized-domain') {
        setErrorMsg('النطاق غير مصرح به بعد في Firebase: يرجى إضافة دومين موقعك (مثل socialcart-five.vercel.app) داخل Firebase Console > Authentication > Settings > Authorized domains.');
      } else if (err.code === 'auth/popup-blocked') {
        setErrorMsg('المتصفح منع النافذة المنبثقة. يرجى السماح بالنوافذ المنبثقة (Popups) للموقع.');
      } else {
        setErrorMsg(`تنبيه مصادقة Firebase: ${err.message || 'يرجى التأكد من تفعيل موفر Google في لوحة تحكم Firebase.'}`);
      }
    } finally {
      googleSignInRef.current = false;
    }
  };

  const handleForgotPassword = () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setResetEmail(loginIdentifier.includes('@') ? loginIdentifier.trim() : '');
    setResetStep('email');
    setResetOtp('');
    setResetNewPassword('');
    setResetConfirmPassword('');
    setResetTotpCode('');
    setResetRequires2FA(false);
    setResetDevCode(null);
    setIsResetMode(true);
  };

  const handleSendResetOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isSubmittingRef.current) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setErrorMsg('لا يوجد اتصال بالإنترنت حالياً.');
      return;
    }
    const emailCheck = validateEmailFormat(resetEmail.trim());
    if (!emailCheck.valid) {
      setErrorMsg(
        emailCheck.reason && emailCheck.reason.includes('ASCII')
          ? emailCheck.reason
          : 'يرجى إدخال بريد إلكتروني صحيح لاستلام رمز إعادة التعيين.'
      );
      return;
    }
    const email = canonicalizeEmail(resetEmail);
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      const res = await fetch('/api/auth/send-reset-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, fax_number: honeypot })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(data?.message || 'تعذر إرسال رمز الاستعادة حالياً.');
        return;
      }
      setResetStep('otp');
      setResetDevCode(typeof data?.devPreviewCode === 'string' ? data.devPreviewCode : null);
      setSuccessMsg(data?.message || 'إذا كان البريد مسجلاً لدينا، فقد تم إرسال رمز إعادة التعيين.');
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم. يرجى المحاولة مرة أخرى.');
    } finally {
      setIsSubmitting(false);
      isSubmittingRef.current = false;
    }
  };

  const handleConfirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isSubmittingRef.current) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setErrorMsg('لا يوجد اتصال بالإنترنت حالياً.');
      return;
    }
    const normalizedOtp = normalizeOtpDigits(resetOtp);
    if (normalizedOtp.length !== 6) {
      setErrorMsg('يرجى إدخال رمز التحقق المكون من 6 أرقام.');
      return;
    }
    const pwCheck = validatePasswordStrength(resetNewPassword, { email: resetEmail });
    if (!pwCheck.valid) {
      setErrorMsg(pwCheck.reason || 'كلمة المرور الجديدة ضعيفة.');
      return;
    }
    if (resetNewPassword !== resetConfirmPassword) {
      setErrorMsg('كلمتا المرور غير متطابقتين.');
      return;
    }
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      const payload: Record<string, string> = {
        email: canonicalizeEmail(resetEmail),
        otpCode: normalizedOtp,
        newPassword: resetNewPassword,
        confirmPassword: resetConfirmPassword,
        fax_number: honeypot
      };
      if (resetTotpCode.trim()) payload.totpCode = resetTotpCode.trim();
      const res = await fetch('/api/auth/reset-password-with-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (data?.requires2FA) {
        setResetRequires2FA(true);
        setErrorMsg(data?.message || 'يرجى إدخال رمز التحقق الثنائي (2FA) لإتمام إعادة التعيين.');
        return;
      }
      if (!res.ok || data?.success === false) {
        setErrorMsg(data?.message || 'رمز التحقق غير صحيح أو منتهي الصلاحية.');
        return;
      }
      setSuccessMsg('تم تغيير كلمة المرور بنجاح! يمكنك الآن تسجيل الدخول.');
      setIsResetMode(false);
      setResetStep('email');
      setLoginIdentifier(canonicalizeEmail(resetEmail));
      setLoginPassword('');
      setResetDevCode(null);
      setResetRequires2FA(false);
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم لتأكيد إعادة تعيين كلمة المرور.');
    } finally {
      setIsSubmitting(false);
      isSubmittingRef.current = false;
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isSubmittingRef.current) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    const rawUsername = regUsername.trim();
    const rawEmail = regEmail.trim();
    const cleanName = regDisplayName.trim();

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setErrorMsg('لا يوجد اتصال بالإنترنت حالياً. يرجى الاتصال بالشبكة لإنشاء الحساب.');
      return;
    }

    const activeSpamLock = CooldownStorage.getRemainingSeconds('anti_spam_reg_lookup');
    if (activeSpamLock > 0) {
      setAntiSpamRemaining(activeSpamLock);
      setErrorMsg(`تم تفعيل قفل مكافحة السبام مؤقتاً. يرجى الانتظار ${formatCooldown(activeSpamLock)}.`);
      return;
    }

    if (!isRobotVerified || !botToken) {
      setErrorMsg('🛡️ يرجى إتمام تحدي التحقق البشري أولاً للمتابعة.');
      return;
    }

    if (!cleanName || !rawUsername || !rawEmail || !regPassword) {
      setErrorMsg('يرجى ملء جميع الحقول المطلوبة.');
      return;
    }

    if (/\s/.test(regUsername)) {
      setErrorMsg('اسم المستخدم يجب أن يكون متصلاً تماماً بدون أي مسافات.');
      return;
    }

    const usernameCheck = validateUsernameFormat(rawUsername);
    if (!usernameCheck.valid) {
      setErrorMsg(usernameCheck.reason || 'اسم المستخدم يجب أن يحتوي فقط على أحرف إنجليزية، أرقام، أو الرموز (_ .).');
      return;
    }

    const emailCheck = validateEmailFormat(rawEmail);
    if (!emailCheck.valid) {
      setErrorMsg(emailCheck.reason || 'صيغة البريد الإلكتروني غير صالحة.');
      return;
    }

    const cleanUsername = rawUsername.toLowerCase();
    const cleanEmail = rawEmail.toLowerCase();
    const canonEmail = canonicalizeEmail(cleanEmail);

    const pwCheck = validatePasswordStrength(regPassword, { username: cleanUsername, email: cleanEmail });
    if (!pwCheck.valid) {
      setErrorMsg(pwCheck.reason || 'كلمة المرور يجب أن تتكون من 8 إلى 64 حرفاً وتحتوي على أحرف وأرقام ورمز.');
      return;
    }

    if (regPassword !== regConfirmPassword) {
      setErrorMsg('كلمتا المرور غير متطابقتين.');
      return;
    }

    // 1. STRICT LOCAL & PROPS UNIQUENESS CHECK
    const savedUsersStr = localStorage.getItem('socialcart_registered_users');
    const savedUsers: User[] = savedUsersStr ? JSON.parse(savedUsersStr) : [];

    const emailTakenLocally = savedUsers.some(u => u.email && canonicalizeEmail(u.email) === canonEmail) ||
      registeredEmails.some(em => canonicalizeEmail(em) === canonEmail);

    if (emailTakenLocally) {
      setErrorMsg(`⚠️ البريد الإلكتروني (${cleanEmail}) مسجل مسبقاً لدينا! لا يمكن إنشاء حساب جديد بنفس البريد.`);
      return;
    }

    const usernameTakenLocally = savedUsers.some(u => u.username && u.username.trim().toLowerCase().replace(/\s+/g, '') === cleanUsername) ||
      registeredUsernames.some(un => un.trim().toLowerCase().replace(/\s+/g, '') === cleanUsername);

    if (usernameTakenLocally) {
      setErrorMsg(`⚠️ اسم المستخدم (@${cleanUsername}) محجوز ومستخدم بالفعل لحساب آخر. يرجى اختيار اسم مستخدم متاح.`);
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);

    const ensureHandshakeToken = async (forceRefresh = false): Promise<string | null> => {
      if (!forceRefresh) {
        if (handshakeToken) return handshakeToken;
        const cached = handshakeCacheRef.current;
        if (cached && cached.token && Date.now() - cached.fetchedAt < 2 * 60 * 1000) {
          setHandshakeToken(cached.token);
          return cached.token;
        }
      }
      try {
        const hsRes = await fetch('/api/auth/handshake', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include'
        });
        if (!hsRes.ok) return null;
        const hsData = await hsRes.json().catch(() => ({}));
        if (typeof hsData?.handshakeToken === 'string') {
          handshakeCacheRef.current = { token: hsData.handshakeToken, fetchedAt: Date.now() };
          setHandshakeToken(hsData.handshakeToken);
          return hsData.handshakeToken;
        }
      } catch {}
      return null;
    };

    // 2. STRICT HANDSHAKE-PROTECTED SERVER AVAILABILITY CHECK
    let activeHs = await ensureHandshakeToken(false);
    try {
      if (activeHs) {
        let checkRes = await fetch(
          `/api/auth/check-availability?username=${encodeURIComponent(cleanUsername)}&email=${encodeURIComponent(cleanEmail)}`,
          {
            headers: { 'x-handshake-token': activeHs },
            credentials: 'include'
          }
        );
        if (checkRes.status === 403) {
          activeHs = await ensureHandshakeToken(true);
          if (activeHs) {
            checkRes = await fetch(
              `/api/auth/check-availability?username=${encodeURIComponent(cleanUsername)}&email=${encodeURIComponent(cleanEmail)}`,
              {
                headers: { 'x-handshake-token': activeHs },
                credentials: 'include'
              }
            );
          }
        }
        if (checkRes.ok) {
          const checkData = await checkRes.json();
          if (checkData.emailTaken) {
            const spam = CooldownStorage.recordFailedUsernameAttempt('reg_lookup');
            if (spam.locked) setAntiSpamRemaining(spam.remainingSeconds);
            setErrorMsg(`⚠️ البريد الإلكتروني (${cleanEmail}) مسجل مسبقاً بحساب آخر. لا يمكن تكرار البريد.`);
            isSubmittingRef.current = false;
            setIsSubmitting(false);
            return;
          }
          if (checkData.usernameTaken) {
            const spam = CooldownStorage.recordFailedUsernameAttempt('reg_lookup');
            if (spam.locked) setAntiSpamRemaining(spam.remainingSeconds);
            setErrorMsg(`⚠️ اسم المستخدم (@${cleanUsername}) محجوز بالفعل لمستخدم آخر. يرجى اختيار اسم مستخدم متاح.`);
            isSubmittingRef.current = false;
            setIsSubmitting(false);
            return;
          }
        } else if (checkRes.status === 429) {
          const errData = await checkRes.json().catch(() => ({}));
          setErrorMsg(errData?.message || 'تم تجاوز حد فحص التوفر مؤقتاً. يرجى الانتظار قليلاً.');
          isSubmittingRef.current = false;
          setIsSubmitting(false);
          return;
        }
      }
    } catch (chkErr) {
      console.warn('Server uniqueness check notice:', chkErr);
    }

    // 3. Start OTP-verified registration flow on server (requires single-use botToken + honeypot)
    try {
      const regHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-bot-token': botToken
      };
      if (activeHs) regHeaders['x-handshake-token'] = activeHs;

      const initRes = await fetch('/api/auth/register-init', {
        method: 'POST',
        headers: regHeaders,
        credentials: 'include',
        body: JSON.stringify({
          displayName: cleanName,
          username: cleanUsername,
          email: cleanEmail,
          password: regPassword,
          fax_number: honeypot,
          botToken
        })
      });
      const initData = await initRes.json().catch(() => ({}));

      // Single-use botToken is consumed on server; reset verification state if request failed
      if (!initRes.ok || initData?.success === false) {
        if (initRes.status === 403 && initData?.invalidBotToken) {
          setIsRobotVerified(false);
          setBotToken(null);
        }
        if (initRes.status === 409) {
          setErrorMsg(`⚠️ ${initData?.message || 'هذا الحساب مسجل مسبقاً بحساب آخر.'}`);
        } else {
          setErrorMsg(initData?.message || 'تعذر بدء إنشاء الحساب حالياً. يرجى المحاولة مرة أخرى.');
        }
        return;
      }

      CooldownStorage.resetFailedUsernameAttempts('reg_lookup');
      setAntiSpamRemaining(0);
      setIsRobotVerified(false);
      setBotToken(null);
      setRegPendingEmail(cleanEmail);
      setRegOtp('');
      setRegDevCode(typeof initData?.devPreviewCode === 'string' ? initData.devPreviewCode : null);
      const nextCd = Math.max(0, Number(initData?.cooldownSeconds || 60));
      CooldownStorage.set('reg_otp_resend', nextCd);
      setRegResendCooldown(nextCd);
      setRegStep('otp');
      setSuccessMsg('تم إرسال رمز التحقق إلى بريدك الإلكتروني. يرجى إدخاله لإتمام إنشاء الحساب.');
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم لإتمام إنشاء الحساب. يرجى المحاولة مرة أخرى.');
    } finally {
      setIsSubmitting(false);
      isSubmittingRef.current = false;
    }
  };

  const handleVerifyRegisterOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isSubmittingRef.current) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setErrorMsg('لا يوجد اتصال بالإنترنت حالياً.');
      return;
    }

    const normalizedOtp = normalizeOtpDigits(regOtp);
    if (normalizedOtp.length !== 6) {
      setErrorMsg('يرجى إدخال رمز التحقق المكون من 6 أرقام.');
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      const targetEmail = (regPendingEmail || regEmail).trim().toLowerCase();
      const verRes = await fetch('/api/auth/register-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          email: targetEmail,
          otpCode: normalizedOtp,
          fax_number: honeypot
        })
      });
      const verData = await verRes.json().catch(() => ({}));

      if (!verRes.ok || !verData?.user) {
        if (verData?.otpExhausted || verData?.otpExpired || verData?.otpMissing || verRes.status === 409) {
          setRegStep('form');
          setRegOtp('');
          setRegDevCode(null);
        }
        setErrorMsg(verData?.message || 'رمز التحقق غير صحيح أو منتهي الصلاحية.');
        return;
      }

      // Clear previous local user session and sign out of Firebase before activating verified account
      localStorage.removeItem('socialcart_user');
      try {
        await signOut(auth);
      } catch {}

      const { password: _ignorePw, ...safeUser } = verData.user as User;

      // Best-effort Firebase Auth sync when configured
      if (isFirebaseReady()) {
        try {
          const userCredential = await createUserWithEmailAndPassword(auth, targetEmail, regPassword);
          await updateProfile(userCredential.user, { displayName: safeUser.displayName }).catch(() => {});
        } catch (fbErr: any) {
          if (fbErr?.code && fbErr.code !== 'auth/email-already-in-use') {
            console.warn('Firebase registration sync notice:', fbErr.code);
          }
        }
      }

      // Persist safe user profile (NO password) in local cache
      localStorage.setItem('socialcart_user', JSON.stringify(safeUser));
      localStorage.setItem('socialcart_logged_in', 'true');
      const freshUsers: User[] = JSON.parse(localStorage.getItem('socialcart_registered_users') || '[]');
      const cleanList = freshUsers.map(u => {
        const { password: _p, ...rest } = u;
        return rest;
      });
      cleanList.push(safeUser);
      localStorage.setItem('socialcart_registered_users', JSON.stringify(cleanList));

      CooldownStorage.resetFailedUsernameAttempts('reg_lookup');
      CooldownStorage.clear('reg_otp_resend');
      setAntiSpamRemaining(0);
      setRegResendCooldown(0);
      setSuccessMsg(`تهانينا يا ${safeUser.displayName}! تم تأكيد البريد وإنشاء حسابك بنجاح 🛡️`);
      setTimeout(() => {
        onLoginSuccess(safeUser);
        onClose();
        setSuccessMsg(null);
      }, 300);
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم لتأكيد رمز التحقق.');
    } finally {
      setIsSubmitting(false);
      isSubmittingRef.current = false;
    }
  };

  const handleResendRegisterOtp = async () => {
    if (regResendCooldown > 0 || isSubmitting || isSubmittingRef.current) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      const targetEmail = (regPendingEmail || regEmail).trim().toLowerCase();
      const res = await fetch('/api/auth/register-resend-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email: targetEmail, fax_number: honeypot })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        if (data?.remainingSeconds) {
          const rem = Math.max(1, Number(data.remainingSeconds));
          CooldownStorage.set('reg_otp_resend', rem);
          setRegResendCooldown(rem);
        }
        setErrorMsg(data?.message || 'تعذر إعادة إرسال الرمز حالياً.');
        return;
      }
      setRegDevCode(typeof data?.devPreviewCode === 'string' ? data.devPreviewCode : null);
      const nextCd = Math.max(0, Number(data?.cooldownSeconds || 60));
      CooldownStorage.set('reg_otp_resend', nextCd);
      setRegResendCooldown(nextCd);
      setSuccessMsg('تم إرسال رمز تحقق جديد إلى بريدك الإلكتروني.');
    } catch {
      setErrorMsg('تعذر الاتصال بالخادم لإعادة إرسال الرمز.');
    } finally {
      setIsSubmitting(false);
      isSubmittingRef.current = false;
    }
  };

  return (
    <div 
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/60 backdrop-blur-sm animate-fadeIn overflow-y-auto"
      onClick={onClose}
    >
      <div 
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-md p-6 sm:p-7 shadow-2xl relative my-auto mx-auto"
        onClick={e => e.stopPropagation()}
      >
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute top-4 left-4 p-2 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Header Branding */}
        <div className="text-center mb-5">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-indigo-600 to-emerald-500 flex items-center justify-center text-white mx-auto mb-3 shadow-lg shadow-indigo-500/20">
            {mode === 'login' ? <LogIn className="w-6 h-6" /> : <UserPlus className="w-6 h-6" />}
          </div>
          <h2 className="text-xl font-black text-slate-900 dark:text-white">
            {mode === 'login' ? 'تسجيل الدخول إلى حسابك' : 'إنشاء حساب جديد في سوشيال كارت'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {mode === 'login'
              ? 'مرحباً بك مجدداً! سجّل دخولك للتفاعل والشراء والبيع الآمن'
              : 'انضم لآلاف المستخدمين والمتاجر الرقمية الموثوقة'}
          </p>
        </div>

        {/* Tab Switcher: Login vs Register */}
        <div className="flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 mb-5 border border-slate-200/80 dark:border-slate-700/80">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setErrorMsg(null);
              setIsRobotVerified(false);
              setBotToken(null);
              setRegStep('form');
            }}
            className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 ${
              mode === 'login'
                ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>تسجيل الدخول</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setErrorMsg(null);
              setIsRobotVerified(false);
              setBotToken(null);
              setRegStep('form');
            }}
            className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 ${
              mode === 'register'
                ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-sm'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>إنشاء حساب</span>
          </button>
        </div>

        {/* Error / Success Notifications */}
        {errorMsg && (
          <div className="mb-4 p-3.5 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-2xl text-rose-700 dark:text-rose-300 text-xs space-y-2.5">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="font-semibold leading-relaxed">{errorMsg}</span>
            </div>
            {mode === 'register' && (errorMsg.includes('مسجل مسبقاً') || errorMsg.includes('تسجيل الدخول') || errorMsg.includes('محجوز')) && (
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setLoginIdentifier(regEmail || regUsername);
                  setLoginPassword('');
                  setErrorMsg(null);
                }}
                className="w-full py-2 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>الانتقال لتسجيل الدخول بهذا الحساب</span>
              </button>
            )}
          </div>
        )}

        {successMsg && (
          <div className="mb-4 p-3 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 rounded-xl text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Firebase Google Auth Button */}
        <div className="mb-4">
          <button
            type="button"
            onClick={handleGoogleSignIn}
            className="w-full py-2.5 px-4 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs rounded-xl shadow-xs transition flex items-center justify-center gap-2 cursor-pointer"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24">
              <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
              <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
              <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
              <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
            </svg>
            <span>تسجيل الدخول عبر Google</span>
          </button>
          
          <div className="flex items-center my-3">
            <div className="flex-1 border-t border-slate-200 dark:border-slate-800"></div>
            <span className="px-2 text-[10px] text-slate-400 font-bold">أو بالبيانات التقليدية</span>
            <div className="flex-1 border-t border-slate-200 dark:border-slate-800"></div>
          </div>
        </div>

        {/* LOGIN FORM / FORGOT PASSWORD OTP FLOW */}
        {mode === 'login' && isResetMode ? (
          <form onSubmit={resetStep === 'email' ? handleSendResetOtp : handleConfirmResetPassword} className="space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">استعادة كلمة المرور عبر البريد (OTP)</span>
              <button
                type="button"
                onClick={() => {
                  setIsResetMode(false);
                  setErrorMsg(null);
                  setSuccessMsg(null);
                }}
                className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1"
              >
                <ArrowRight className="w-3 h-3" />
                <span>العودة للدخول</span>
              </button>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                البريد الإلكتروني المسجل
              </label>
              <input
                type="email"
                data-testid="forgot-reset-email-input"
                value={resetEmail}
                onChange={e => setResetEmail(e.target.value)}
                placeholder="name@example.com"
                disabled={resetStep === 'otp'}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-none disabled:opacity-60"
                required
              />
            </div>

            {resetStep === 'otp' && (
              <>
                {resetDevCode && (
                  <div
                    data-testid="forgot-reset-dev-otp"
                    className="p-2.5 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-xl text-amber-800 dark:text-amber-200 text-[11px] flex items-center justify-between"
                  >
                    <span>رمز التحقق التجريبي (معاينة):</span>
                    <span className="font-mono font-black tracking-widest select-all">{resetDevCode}</span>
                  </div>
                )}
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    رمز التحقق (6 أرقام)
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    inputMode="numeric"
                    maxLength={24}
                    data-testid="forgot-reset-otp-input"
                    value={resetOtp}
                    onChange={e => setResetOtp(e.target.value)}
                    placeholder="000000"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-center font-mono font-bold tracking-[0.3em] text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                    required
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">كلمة المرور الجديدة</label>
                    <input
                      type="password"
                      data-testid="forgot-reset-new-password-input"
                      value={resetNewPassword}
                      onChange={e => setResetNewPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">تأكيد الكلمة</label>
                    <input
                      type="password"
                      data-testid="forgot-reset-confirm-password-input"
                      value={resetConfirmPassword}
                      onChange={e => setResetConfirmPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                      required
                    />
                  </div>
                </div>
                {resetRequires2FA && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                      رمز التحقق الثنائي (2FA) أو رمز الاسترداد
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      data-testid="forgot-reset-totp-input"
                      value={resetTotpCode}
                      onChange={e => setResetTotpCode(e.target.value)}
                      placeholder="123456"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-center font-mono text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                      required
                    />
                  </div>
                )}
              </>
            )}

            <button
              type="submit"
              data-testid={resetStep === 'email' ? 'forgot-reset-send-btn' : 'forgot-reset-submit-btn'}
              disabled={isSubmitting}
              className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-xs shadow-md transition flex items-center justify-center gap-2"
            >
              <Mail className="w-4 h-4" />
              <span>{isSubmitting ? 'جاري التنفيذ...' : resetStep === 'email' ? 'إرسال رمز الاستعادة (OTP)' : 'تحديث كلمة المرور'}</span>
            </button>
          </form>
        ) : mode === 'login' ? (
          <form onSubmit={handleLoginSubmit} className="space-y-3.5">
            <input
              type="text"
              name="fax_number"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              className="sr-only opacity-0 pointer-events-none h-0 w-0 absolute"
            />
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                البريد الإلكتروني أو اسم المستخدم
              </label>
              <div className="relative">
                <input
                  type="text"
                  value={loginIdentifier}
                  onChange={e => setLoginIdentifier(e.target.value)}
                  placeholder="name@example.com أو اسم المستخدم"
                  className="w-full px-3.5 py-2.5 pl-10 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                  required
                />
                <UserIcon className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  كلمة المرور
                </label>
                <button
                  type="button"
                  data-testid="forgot-password-btn"
                  onClick={handleForgotPassword}
                  className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  نسيت كلمة المرور؟
                </button>
              </div>
              <div className="relative">
                <input
                  type={showLoginPassword ? 'text' : 'password'}
                  value={loginPassword}
                  onChange={e => setLoginPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3.5 py-2.5 pl-10 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowLoginPassword(!showLoginPassword)}
                  className="absolute left-3 top-3 text-slate-400 hover:text-slate-600"
                >
                  {showLoginPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {requiresLogin2FA && (
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  رمز التحقق الثنائي (2FA) أو رمز الاسترداد الاحتياطي
                </label>
                <input
                  type="text"
                  dir="ltr"
                  data-testid="login-totp-input"
                  value={loginTotpCode}
                  onChange={e => setLoginTotpCode(e.target.value)}
                  placeholder="123456 أو ABCD-EF12"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-indigo-300 dark:border-indigo-700 text-center font-mono text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                  required
                />
              </div>
            )}

            {/* Anti-Bot Verification Challenge */}
            <div className="pt-1">
              <RobotVerification
                isVerified={isRobotVerified}
                onVerify={(tok) => {
                  setBotToken(tok);
                  setIsRobotVerified(true);
                  setErrorMsg(null);
                }}
                onReset={() => {
                  setBotToken(null);
                  setIsRobotVerified(false);
                }}
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-xs shadow-md shadow-indigo-500/20 transition flex items-center justify-center gap-2 mt-4"
            >
              <LogIn className="w-4 h-4" />
              <span>{isSubmitting ? 'جاري التحقق...' : 'تسجيل الدخول'}</span>
            </button>
          </form>
        ) : regStep === 'otp' ? (
          /* REGISTER OTP VERIFICATION STEP */
          <form onSubmit={handleVerifyRegisterOtp} className="space-y-3.5">
            <input
              type="text"
              name="fax_number"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              className="sr-only opacity-0 pointer-events-none h-0 w-0 absolute"
            />
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">تأكيد البريد الإلكتروني (OTP)</span>
              <button
                type="button"
                onClick={() => {
                  setRegStep('form');
                  setErrorMsg(null);
                  setSuccessMsg(null);
                }}
                className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 cursor-pointer"
              >
                <ArrowRight className="w-3 h-3" />
                <span>تعديل البيانات</span>
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              أدخل رمز التحقق المكوّن من 6 أرقام المرسل إلى <strong className="font-mono text-slate-700 dark:text-slate-200">{regPendingEmail || regEmail}</strong> لتفعيل حسابك.
            </p>
            {regDevCode && (
              <div
                data-testid="register-dev-otp"
                className="p-2.5 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-xl text-amber-800 dark:text-amber-200 text-[11px] flex items-center justify-between"
              >
                <span>رمز التحقق التجريبي (معاينة):</span>
                <span className="font-mono font-black tracking-widest select-all">{regDevCode}</span>
              </div>
            )}
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                رمز التحقق (6 أرقام)
              </label>
              <input
                type="text"
                dir="ltr"
                inputMode="numeric"
                maxLength={24}
                data-testid="register-otp-input"
                value={regOtp}
                onChange={e => setRegOtp(e.target.value)}
                placeholder="000000"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-center font-mono font-bold tracking-[0.3em] text-sm text-slate-900 dark:text-white focus:ring-2 focus:ring-emerald-500 focus:outline-none"
                required
              />
            </div>
            <button
              type="submit"
              data-testid="register-verify-btn"
              disabled={isSubmitting}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs shadow-md shadow-emerald-500/20 transition flex items-center justify-center gap-2 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{isSubmitting ? 'جاري التأكيد...' : 'تأكيد البريد وتفعيل الحساب'}</span>
            </button>
            <button
              type="button"
              data-testid="register-resend-otp-btn"
              onClick={handleResendRegisterOtp}
              disabled={isSubmitting || regResendCooldown > 0}
              className="w-full py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition cursor-pointer"
            >
              {regResendCooldown > 0 ? (
                <span data-testid="register-resend-timer">إعادة الإرسال بعد {formatCooldown(regResendCooldown)}</span>
              ) : (
                'إعادة إرسال رمز التحقق'
              )}
            </button>
          </form>
        ) : (
          /* REGISTER FORM */
          <form onSubmit={handleRegisterSubmit} className="space-y-3">
            <input
              type="text"
              name="fax_number"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              className="sr-only opacity-0 pointer-events-none h-0 w-0 absolute"
            />
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  الاسم الشخصي أو اسم المتجر (الاسم الظاهر)
                </label>
                <span className="text-[10px] text-slate-400 font-normal">يظهر في ملفك ومنشوراتك</span>
              </div>
              <input
                type="text"
                value={regDisplayName}
                onChange={e => setRegDisplayName(e.target.value)}
                placeholder="مثال: عبد الله السعيد"
                className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                required
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  اسم المستخدم الفريد (@Username)
                </label>
                <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-medium">معرّف خاص بك لا يتكرر</span>
              </div>
              <input
                type="text"
                data-testid="register-username-input"
                value={regUsername}
                onChange={e => {
                  const noSpaces = e.target.value.replace(/\s+/g, '');
                  setRegUsername(noSpaces);
                }}
                onKeyDown={e => {
                  if (e.key === ' ' || e.code === 'Space') {
                    e.preventDefault();
                  }
                }}
                placeholder="abdullah_dev"
                autoComplete="username"
                dir="ltr"
                className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-none font-mono"
                required
              />
              {usernameCheckStatus !== 'idle' && (
                <p
                  data-testid="register-availability-status"
                  className={`text-[10px] font-bold mt-1 flex items-center gap-1.5 ${
                    usernameCheckStatus === 'available'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : usernameCheckStatus === 'taken'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-400'
                  }`}
                >
                  {usernameCheckStatus === 'checking' ? (
                    <>
                      <Skeleton as="span" className="inline-block w-14 h-2.5 rounded-full" />
                      <span>جاري فحص التوفر...</span>
                    </>
                  ) : usernameCheckStatus === 'available' ? (
                    'اسم المستخدم متاح.'
                  ) : (
                    'اسم المستخدم محجوز بالفعل.'
                  )}
                </p>
              )}
              {antiSpamRemaining > 0 && (
                <p data-testid="anti-spam-cooldown" className="text-[10px] font-bold mt-1 text-amber-600 dark:text-amber-400">
                  تم تفعيل قفل مكافحة السبام مؤقتاً: يرجى الانتظار {formatCooldown(antiSpamRemaining)}
                </p>
              )}
              <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-1">
                معرف إنجليزي متصل تماماً بدون مسافات، يخص حسابك هذا فقط ولا يمكن أن يتطابق مع مستخدم آخر.
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                البريد الإلكتروني
              </label>
              <input
                type="email"
                value={regEmail}
                onChange={e => setRegEmail(e.target.value)}
                placeholder="name@example.com"
                className="w-full px-3.5 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  كلمة المرور
                </label>
                <input
                  type={showRegPassword ? 'text' : 'password'}
                  value={regPassword}
                  onChange={e => setRegPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  تأكيد الكلمة
                </label>
                <input
                  type={showRegPassword ? 'text' : 'password'}
                  value={regConfirmPassword}
                  onChange={e => setRegConfirmPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            {/* Anti-Bot Verification Challenge */}
            <div className="pt-1">
              <RobotVerification
                isVerified={isRobotVerified}
                onVerify={(tok) => {
                  setBotToken(tok);
                  setIsRobotVerified(true);
                  setErrorMsg(null);
                }}
                onReset={() => {
                  setBotToken(null);
                  setIsRobotVerified(false);
                }}
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs shadow-md shadow-emerald-500/20 transition flex items-center justify-center gap-2 mt-4"
            >
              <UserPlus className="w-4 h-4" />
              <span>إنشاء الحساب وبدء التجربة</span>
            </button>
          </form>
        )}

        <div className="mt-5 text-center text-[11px] text-slate-400 dark:text-slate-500">
          بالتسجيل أو الدخول، فإنك توافق على شروط وسياسات منصة سوشيال كارت.
        </div>
      </div>
    </div>
  );
};
