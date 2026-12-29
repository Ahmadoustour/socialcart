import React, { useState, useRef, useEffect } from 'react';
import { getSafeMediaUrl, getSafeVideoPreviewUrl } from '../utils/urlUtils';
import { ACCEPTED_IMAGE_TYPES, compressImageToWebP } from '../utils/imageUtils';
import { 
  User as UserIcon, 
  CreditCard, 
  Lock, 
  ShieldCheck, 
  BadgeCheck, 
  Check, 
  AlertTriangle, 
  Save, 
  Star, 
  KeyRound,
  Eye,
  EyeOff,
  LogOut,
  Camera,
  Upload,
  Sparkles,
  X,
  RefreshCw,
  Link2,
  CheckCircle2,
  Mail,
  Smartphone,
  Shield,
  FileText,
  Package,
  Trash2,
  Plus,
  Globe,
  Store,
  MessageCircle,
  Heart,
  Share2,
  ExternalLink,
  Play,
  Download
} from 'lucide-react';
import { User, SavedCard, Post, Product, MediaItem, Order } from '../types';
import { MediaLightboxModal } from './MediaLightboxModal';
import {
  Skeleton,
  PostCardSkeleton,
  ProductCardSkeleton,
  SessionCardSkeleton,
  ProfileStatsSkeleton
} from './Skeleton';
import { ImageWithSkeleton, VideoWithSkeleton } from './MediaWithSkeleton';
import { formatRelativeTime } from '../utils/dateUtils';
import { 
  validateCreditCardNumber, 
  validateCardExpiry, 
  validateCardCVV, 
  formatCardNumber, 
  validateCardHolder,
  sendSecurityAlertEmail 
} from '../utils/security';
import { canonicalizeEmail, normalizeOtpDigits, validateEmailFormat, validatePasswordStrength } from '../utils/authSecurity';

const PRESET_AVATARS = [
  { id: 'av_1', label: 'مطور ومبرمج', url: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=250&auto=format&fit=crop&q=80' },
  { id: 'av_2', label: 'مصممة محترفة', url: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=250&auto=format&fit=crop&q=80' },
  { id: 'av_3', label: 'رائد أعمال', url: 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?w=250&auto=format&fit=crop&q=80' },
  { id: 'av_4', label: 'مبتكرة محتوى', url: 'https://images.unsplash.com/photo-1580489944761-15a19d654956?w=250&auto=format&fit=crop&q=80' },
  { id: 'av_5', label: 'مهندس برمجيات', url: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=250&auto=format&fit=crop&q=80' },
  { id: 'av_6', label: 'خبيرة استشارية', url: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=250&auto=format&fit=crop&q=80' },
  { id: 'av_7', label: 'مطور تطبيقات', url: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=250&auto=format&fit=crop&q=80' },
  { id: 'av_8', label: 'مصممة واجهات', url: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=250&auto=format&fit=crop&q=80' },
  { id: 'av_9', label: 'مستشار تسويق', url: 'https://images.unsplash.com/photo-1519085360753-af0119f7cbe7?w=250&auto=format&fit=crop&q=80' },
  { id: 'av_10', label: 'أفاتار 3D ملهم', url: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=250&auto=format&fit=crop&q=80' },
  { id: 'av_11', label: 'فن رقمي حديث', url: 'https://images.unsplash.com/photo-1634017839464-5c339ebe3cb4?w=250&auto=format&fit=crop&q=80' },
  { id: 'av_12', label: 'هوية رقمية تقنية', url: 'https://images.unsplash.com/photo-1618172193763-c511deb635ca?w=250&auto=format&fit=crop&q=80' }
];

interface ProfileViewProps {
  currentUser: User;
  onUpdateProfile: (updated: Partial<User>) => void;
  onAuthUserUpdated?: (updatedUser: User, extra?: { newPassword?: string; newEmail?: string }) => void;
  registeredUsernames?: string[];
  registeredEmails?: string[];
  onLogout?: () => void;
  onImmediateLogout?: () => void;
  onAccountDeleted?: (deletedUser: User) => void;
  posts?: Post[];
  products?: Product[];
  orders?: Order[];
  onDeletePost?: (postId: string) => void;
  onDeleteProduct?: (productId: string) => void;
  onOpenCreatePost?: () => void;
  onOpenCreateProduct?: () => void;
  initialTab?: 'info' | 'my-posts' | 'my-products' | 'security' | 'payment' | 'stats';
  onNavigateToFeed?: () => void;
  onNavigateToMarket?: () => void;
  isPostsLoading?: boolean;
  isProductsLoading?: boolean;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  currentUser,
  onUpdateProfile,
  onAuthUserUpdated,
  registeredUsernames = [],
  registeredEmails = [],
  onLogout,
  onImmediateLogout,
  onAccountDeleted,
  posts = [],
  products = [],
  orders = [],
  onDeletePost,
  onDeleteProduct,
  onOpenCreatePost,
  onOpenCreateProduct,
  initialTab = 'info',
  onNavigateToFeed,
  onNavigateToMarket,
  isPostsLoading = false,
  isProductsLoading = false
}) => {
  const [activeTab, setActiveTab] = useState<'info' | 'my-posts' | 'my-products' | 'security' | 'payment' | 'stats'>(
    initialTab
  );

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  const [deleteConfirmTarget, setDeleteConfirmTarget] = useState<{
    type: 'post' | 'product';
    id: string;
    title: string;
  } | null>(null);

  const myPosts = (posts || []).filter(
    p =>
      p.userId === currentUser.id ||
      p.author?.id === currentUser.id
  );

  const myProducts = (products || []).filter(
    p => p.sellerId === currentUser.id
  );

  const getPostLikesCount = (p: Post) =>
    Array.isArray(p.likedUserIds)
      ? p.likedUserIds.filter(uid => uid && uid !== 'guest').length
      : (p.likesCount || 0);

  const totalLikesReceived = myPosts.reduce((acc, p) => acc + getPostLikesCount(p), 0);
  const totalCommentsReceived = myPosts.reduce((acc, p) => acc + ((p.comments && p.comments.length) || 0), 0);
  const totalProductSales = myProducts.reduce((acc, p) => acc + (p.salesCount || 0), 0);
  const totalRevenue = myProducts.reduce((acc, p) => acc + ((p.price || 0) * (p.salesCount || 0)), 0);

  const productReviews = myProducts.flatMap(p => p.reviews || []);
  const calculatedAvgRating = productReviews.length > 0
    ? Number((productReviews.reduce((sum, r) => sum + r.rating, 0) / productReviews.length).toFixed(1))
    : null;
  const effectiveRating = calculatedAvgRating ?? currentUser.sellerRating ?? 5.0;
  const effectiveReviewsCount = productReviews.length > 0 ? productReviews.length : (currentUser.sellerReviewsCount || 0);
  const liveTotalSales = Math.max(currentUser.totalSales || 0, totalProductSales);

  const isVideoUrl = (url?: string) => {
    if (!url) return false;
    return /\.(mp4|webm|ogg|mov)(\?.*)?$/i.test(url) || url.includes('assets.mixkit.co') || url.includes('/video/');
  };

  const [lightboxState, setLightboxState] = useState<{
    isOpen: boolean;
    mediaList: MediaItem[];
    initialIndex: number;
    title?: string;
    author?: { displayName: string; avatar: string; username?: string };
  }>({
    isOpen: false,
    mediaList: [],
    initialIndex: 0
  });

  // Info Tab State
  const [displayName, setDisplayName] = useState(currentUser.displayName);
  const [username, setUsername] = useState(currentUser.username);
  const [email, setEmail] = useState(currentUser.email);
  const [bio, setBio] = useState(currentUser.bio || '');
  const [avatar, setAvatar] = useState(currentUser.avatar);
  const [infoSuccess, setInfoSuccess] = useState(false);
  const [infoError, setInfoError] = useState<string | null>(null);

  // Avatar Edit Modal State
  const [isAvatarModalOpen, setIsAvatarModalOpen] = useState(false);
  const [avatarModalTab, setAvatarModalTab] = useState<'upload' | 'preset' | 'url'>('upload');
  const [tempAvatar, setTempAvatar] = useState(currentUser.avatar);
  const [urlInput, setUrlInput] = useState('');
  const [avatarUploadError, setAvatarUploadError] = useState<string | null>(null);
  const [isCompressingAvatar, setIsCompressingAvatar] = useState(false);
  const [avatarToast, setAvatarToast] = useState(false);

  // File input refs
  const modalFileInputRef = useRef<HTMLInputElement>(null);
  const directFileInputRef = useRef<HTMLInputElement>(null);

  // Sync state if currentUser changes (e.g., account switch)
  useEffect(() => {
    setDisplayName(currentUser.displayName);
    setUsername(currentUser.username);
    setEmail(currentUser.email);
    setBio(currentUser.bio || '');
    setAvatar(currentUser.avatar);
    setTempAvatar(currentUser.avatar);
    setIsEmailVerifiedState(Boolean(currentUser.isEmailVerified));
    if (currentUser.savedCard) {
      setRawCardNumber(currentUser.savedCard.cardNumber);
      setCardHolder(currentUser.savedCard.cardHolder);
      setExpiry(currentUser.savedCard.expiry);
    } else {
      setRawCardNumber('');
      setCardHolder('');
      setExpiry('');
      setCvv('');
    }
  }, [currentUser]);

  // Security Tab State
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [securitySuccess, setSecuritySuccess] = useState(false);
  const [securityError, setSecurityError] = useState<string | null>(null);
  const [pwChangeMode, setPwChangeMode] = useState<'old_password' | 'email_otp'>('old_password');
  const [pwTotpCode, setPwTotpCode] = useState('');
  const [pwRequires2FA, setPwRequires2FA] = useState(false);
  const [pwResetOtp, setPwResetOtp] = useState('');
  const [pwResetStep, setPwResetStep] = useState<'send' | 'confirm'>('send');
  const [pwResetDevCode, setPwResetDevCode] = useState<string | null>(null);
  const [pwResetNotice, setPwResetNotice] = useState<string | null>(null);
  const [isSendingPwResetOtp, setIsSendingPwResetOtp] = useState(false);

  // 2FA (TOTP + Backup Codes) State
  const [twoFactorSetupData, setTwoFactorSetupData] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [twoFactorCodeInput, setTwoFactorCodeInput] = useState('');
  const [twoFactorPasswordInput, setTwoFactorPasswordInput] = useState('');
  const [twoFactorBackupCodes, setTwoFactorBackupCodes] = useState<string[] | null>(null);
  const [twoFactorMsg, setTwoFactorMsg] = useState<string | null>(null);
  const [twoFactorErr, setTwoFactorErr] = useState<string | null>(null);
  const [is2FALoading, setIs2FALoading] = useState(false);

  // Security Lock (PIN / Pattern) State
  const [lockPassword, setLockPassword] = useState('');
  const [lockPin, setLockPin] = useState('');
  const [lockPattern, setLockPattern] = useState('');
  const [lockMsg, setLockMsg] = useState<string | null>(null);
  const [lockErr, setLockErr] = useState<string | null>(null);
  const [isLockSaving, setIsLockSaving] = useState(false);

  // Active Sessions State
  const [activeSessions, setActiveSessions] = useState<Array<{
    id: string;
    deviceId: string;
    userAgent: string;
    createdAt: number;
    lastActiveAt?: number;
    isCurrent?: boolean;
  }>>([]);
  const [isSessionsLoading, setIsSessionsLoading] = useState(false);
  const [sessionsMsg, setSessionsMsg] = useState<string | null>(null);
  const sessionsReqIdRef = useRef<number>(0);
  const requestDeleteOtpRef = useRef(false);
  const confirmDeleteAccountRef = useRef(false);
  const emailChangeRequestRef = useRef(false);
  const emailChangeConfirmRef = useRef(false);
  const saveSecurityRef = useRef(false);
  const sendPwResetOtpRef = useRef(false);
  const confirmPwResetRef = useRef(false);
  const logoutAllRef = useRef(false);
  const twoFactorOpRef = useRef(false);
  const lockSaveRef = useRef(false);
  const sendEmailVerifyOtpRef = useRef(false);
  const confirmEmailVerifyOtpRef = useRef(false);
  const cardOtpRequestRef = useRef(false);
  const cardOtpConfirmRef = useRef(false);

  // Email Verification State
  const [showEmailVerifyModal, setShowEmailVerifyModal] = useState(false);
  const [emailOtp, setEmailOtp] = useState('');
  const [emailVerifySuccess, setEmailVerifySuccess] = useState(false);
  const [emailOtpError, setEmailOtpError] = useState<string | null>(null);
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isEmailVerifiedState, setIsEmailVerifiedState] = useState(Boolean(currentUser.isEmailVerified ?? true));
  const [emailVerifyDevOtp, setEmailVerifyDevOtp] = useState<string | null>(null);
  const [otpServerMsg, setOtpServerMsg] = useState<string | null>(null);

  // Card Tab State
  const [rawCardNumber, setRawCardNumber] = useState(currentUser.savedCard?.cardNumber || '');
  const [cardHolder, setCardHolder] = useState(currentUser.savedCard?.cardHolder || '');
  const [expiry, setExpiry] = useState(currentUser.savedCard?.expiry || '');
  const [cvv, setCvv] = useState('');
  const [cardSuccess, setCardSuccess] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);
  const [cardSecurityNotice, setCardSecurityNotice] = useState<string | null>(null);

  // Email Change Verification Flow
  const [isEmailChangeModalOpen, setIsEmailChangeModalOpen] = useState(false);
  const [pendingNewEmail, setPendingNewEmail] = useState('');
  const [emailChangeOtp, setEmailChangeOtp] = useState('');
  const [emailChangeDevOtp, setEmailChangeDevOtp] = useState<string | null>(null);
  const [emailChangeOtpError, setEmailChangeOtpError] = useState<string | null>(null);
  const [emailChangeOtpNotice, setEmailChangeOtpNotice] = useState<string | null>(null);
  const [isSendingEmailChangeOtp, setIsSendingEmailChangeOtp] = useState(false);
  const [emailChangeRequiresPassword, setEmailChangeRequiresPassword] = useState(false);
  const [emailChangePassword, setEmailChangePassword] = useState('');

  // Card Action OTP Verification Flow (Save / Remove)
  const [isCardOtpModalOpen, setIsCardOtpModalOpen] = useState(false);
  const [cardOtpAction, setCardOtpAction] = useState<'save' | 'remove'>('save');
  const [pendingCardData, setPendingCardData] = useState<SavedCard | null>(null);
  const [cardOtpInput, setCardOtpInput] = useState('');

  const [cardOtpError, setCardOtpError] = useState<string | null>(null);
  const [cardOtpNotice, setCardOtpNotice] = useState<string | null>(null);
  const [isSendingCardOtp, setIsSendingCardOtp] = useState(false);

  // 60-Second Cooldown Intervals for OTP Resends (Security Anti-Spam)
  const [cardOtpCooldown, setCardOtpCooldown] = useState(0);
  const [emailChangeOtpCooldown, setEmailChangeOtpCooldown] = useState(0);
  const [emailVerifyOtpCooldown, setEmailVerifyOtpCooldown] = useState(0);

  useEffect(() => {
    if (cardOtpCooldown <= 0) return;
    const timer = setInterval(() => {
      setCardOtpCooldown(prev => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [cardOtpCooldown]);

  useEffect(() => {
    if (emailChangeOtpCooldown <= 0) return;
    const timer = setInterval(() => {
      setEmailChangeOtpCooldown(prev => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [emailChangeOtpCooldown]);

  useEffect(() => {
    if (emailVerifyOtpCooldown <= 0) return;
    const timer = setInterval(() => {
      setEmailVerifyOtpCooldown(prev => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [emailVerifyOtpCooldown]);

  // Account Deletion Modal State (Password + Email OTP + Safe Backup)
  const [isDeleteAccountModalOpen, setIsDeleteAccountModalOpen] = useState(false);
  const isDeleteModalOpenRef = useRef<boolean>(false);
  const deletePreflightReqIdRef = useRef<number>(0);
  useEffect(() => {
    isDeleteModalOpenRef.current = isDeleteAccountModalOpen;
  }, [isDeleteAccountModalOpen]);
  const [deleteStep, setDeleteStep] = useState<'verify' | 'otp'>('verify');
  const [deletePreflightLoading, setDeletePreflightLoading] = useState(false);
  const [deletePreflight, setDeletePreflight] = useState<{
    canDelete: boolean;
    hasPassword: boolean;
    hasEmail: boolean;
    hasVerifiedEmail: boolean;
    requiresEmailOtp: boolean;
    maskedEmail: string;
  } | null>(null);
  const [deletePassword, setDeletePassword] = useState('');
  const [showDeletePassword, setShowDeletePassword] = useState(false);
  const [deleteOtpInput, setDeleteOtpInput] = useState('');
  const [deleteHoneypot, setDeleteHoneypot] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteNotice, setDeleteNotice] = useState<string | null>(null);
  const [deleteDevPreviewCode, setDeleteDevPreviewCode] = useState<string | null>(null);
  const [isRequestingDeleteOtp, setIsRequestingDeleteOtp] = useState(false);
  const [isDeletingAccount, setIsDeletingAccount] = useState(false);
  const [deleteOtpCooldown, setDeleteOtpCooldown] = useState(0);
  const [backupDownloaded, setBackupDownloaded] = useState(false);
  const [deleteTotpCode, setDeleteTotpCode] = useState('');
  const [deleteRequires2FA, setDeleteRequires2FA] = useState(false);

  useEffect(() => {
    if (deleteOtpCooldown <= 0) return;
    const timer = setInterval(() => {
      setDeleteOtpCooldown(prev => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [deleteOtpCooldown]);

  useEffect(() => {
    if (!isDeleteAccountModalOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isDeletingAccount && !isRequestingDeleteOtp) {
        setIsDeleteAccountModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isDeleteAccountModalOpen, isDeletingAccount, isRequestingDeleteOtp]);

  const handleCloseDeleteAccountModal = () => {
    if (isDeletingAccount || isRequestingDeleteOtp) return;
    setIsDeleteAccountModalOpen(false);
  };

  const handleOpenDeleteAccountModal = async () => {
    setDeleteStep('verify');
    setDeletePassword('');
    setShowDeletePassword(false);
    setDeleteOtpInput('');
    setDeleteHoneypot('');
    setDeleteError(null);
    setDeleteNotice(null);
    setDeleteDevPreviewCode(null);
    setDeleteTotpCode('');
    setDeleteRequires2FA(false);
    setBackupDownloaded(false);
    setDeletePreflight(null);
    isDeleteModalOpenRef.current = true;
    setIsDeleteAccountModalOpen(true);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setDeleteError('لا يوجد اتصال بالإنترنت حالياً. يرجى الاتصال بالشبكة لإتمام حذف الحساب بأمان.');
      return;
    }

    const reqId = ++deletePreflightReqIdRef.current;
    setDeletePreflightLoading(true);
    try {
      const res = await fetch('/api/auth/delete-account/preflight', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          userId: currentUser.id,
          username: currentUser.username,
          email: currentUser.email,
          fax_number: deleteHoneypot
        })
      });
      const data = await res.json().catch(() => ({}));
      if (deletePreflightReqIdRef.current !== reqId || !isDeleteModalOpenRef.current) return;
      if (!res.ok || data.success === false) {
        setDeleteError(data.message || 'تعذر التحقق من بيانات الحساب حالياً.');
      } else {
        setDeleteRequires2FA(Boolean(data.twoFactorEnabled || currentUser.twoFactorEnabled));
        setDeletePreflight({
          canDelete: true,
          hasPassword: Boolean(data.hasPassword),
          hasEmail: Boolean(data.hasEmail),
          hasVerifiedEmail: Boolean(data.hasVerifiedEmail),
          requiresEmailOtp: Boolean(data.requiresEmailOtp),
          maskedEmail: data.maskedEmail || currentUser.email || ''
        });
      }
    } catch {
      if (deletePreflightReqIdRef.current !== reqId || !isDeleteModalOpenRef.current) return;
      setDeleteError('تعذر الاتصال بالخادم. يرجى التأكد من الشبكة والمحاولة مرة أخرى.');
    } finally {
      if (deletePreflightReqIdRef.current === reqId) {
        setDeletePreflightLoading(false);
      }
    }
  };

  const handleExportSafeBackup = async () => {
    try {
      let exportPosts = myPosts;
      let exportProducts = myProducts;
      let exportOrders = orders || [];

      if (currentUser.id && currentUser.id !== 'guest') {
        const [postsRes, prodsRes, ordersRes] = await Promise.all([
          fetch(`/api/posts?authorId=${encodeURIComponent(currentUser.id)}`).then(r => (r.ok ? r.json() : null)).catch(() => null),
          fetch(`/api/products?sellerId=${encodeURIComponent(currentUser.id)}`).then(r => (r.ok ? r.json() : null)).catch(() => null),
          fetch('/api/orders', { credentials: 'include' }).then(r => (r.ok ? r.json() : null)).catch(() => null)
        ]);
        if (Array.isArray(postsRes)) exportPosts = postsRes;
        if (Array.isArray(prodsRes)) exportProducts = prodsRes;
        if (Array.isArray(ordersRes)) exportOrders = ordersRes;
      }

      const safePayload = {
        exportedAt: new Date().toISOString(),
        account: {
          displayName: currentUser.displayName,
          username: currentUser.username,
          bio: currentUser.bio || '',
          joinedDate: currentUser.joinedDate,
          isVerifiedSeller: Boolean(currentUser.isVerifiedSeller),
          sellerRating: currentUser.sellerRating || 0,
          totalSales: currentUser.totalSales || 0
        },
        posts: exportPosts.map(p => ({
          title: p.title,
          description: p.description,
          createdAt: p.createdAt,
          likesCount: getPostLikesCount(p),
          commentsCount: typeof p.commentsCount === 'number' ? p.commentsCount : (Array.isArray(p.comments) ? p.comments.length : 0)
        })),
        products: exportProducts.map(p => ({
          title: p.title,
          price: p.price,
          currency: 'USD',
          category: p.category,
          createdAt: p.createdAt
        })),
        orders: exportOrders.map(o => ({
          productTitle: o.productTitle,
          quantity: o.quantity,
          totalPaid: o.totalPaid,
          currency: 'USD',
          status: o.status,
          purchasedAt: o.purchasedAt
        }))
      };

      const blob = new Blob([JSON.stringify(safePayload, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `socialcart-backup-${currentUser.username || 'account'}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setBackupDownloaded(true);
      setTimeout(() => setBackupDownloaded(false), 3000);
    } catch {
      setDeleteError('تعذر تنزيل النسخة الاحتياطية حالياً.');
    }
  };

  const handleRequestDeleteOtp = async () => {
    if (isRequestingDeleteOtp || requestDeleteOtpRef.current) return;
    setDeleteError(null);
    setDeleteNotice(null);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setDeleteError('لا يوجد اتصال بالإنترنت حالياً. يرجى الاتصال بالشبكة أولاً.');
      return;
    }

    const needsPassword = deletePreflight ? deletePreflight.hasPassword : Boolean(currentUser.hasPassword ?? currentUser.password);
    if (needsPassword && !deletePassword) {
      setDeleteError('يرجى إدخال كلمة المرور الحالية للمتابعة.');
      return;
    }

    if (deleteOtpCooldown > 0 && deleteStep === 'otp') {
      setDeleteError(`يرجى الانتظار ${deleteOtpCooldown} ثانية قبل إعادة إرسال رمز جديد.`);
      return;
    }

    requestDeleteOtpRef.current = true;
    setIsRequestingDeleteOtp(true);
    try {
      const res = await fetch('/api/auth/delete-account/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          userId: currentUser.id,
          username: currentUser.username,
          email: currentUser.email,
          password: deletePassword,
          fax_number: deleteHoneypot
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) {
        if (data.remainingSeconds || data.retryAfter) {
          setDeleteOtpCooldown(Number(data.remainingSeconds || data.retryAfter) || 60);
        }
        setDeleteError(data.message || 'تعذر إرسال رمز التحقق حالياً.');
        return;
      }

      setDeleteStep('otp');
      setDeleteOtpCooldown(Number(data.cooldownSeconds) || 60);
      setDeleteDevPreviewCode(typeof data.devPreviewCode === 'string' ? data.devPreviewCode : null);
      setDeleteNotice(data.message || 'تم إرسال رمز التحقق إلى بريدك الإلكتروني.');
    } catch {
      setDeleteError('تعذر الاتصال بالخادم لإرسال رمز التحقق. يرجى المحاولة مرة أخرى.');
    } finally {
      setIsRequestingDeleteOtp(false);
      requestDeleteOtpRef.current = false;
    }
  };

  const handleConfirmDeleteAccount = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isDeletingAccount || confirmDeleteAccountRef.current) return;
    setDeleteError(null);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setDeleteError('لا يوجد اتصال بالإنترنت حالياً. لا يمكن تنفيذ الحذف دون اتصال بالخادم.');
      return;
    }

    const needsPassword = deletePreflight ? deletePreflight.hasPassword : Boolean(currentUser.hasPassword ?? currentUser.password);
    if (needsPassword && !deletePassword) {
      setDeleteError('يرجى إدخال كلمة المرور الحالية.');
      return;
    }

    const needsOtp = deleteStep === 'otp' || Boolean(deletePreflight?.requiresEmailOtp);
    if (needsOtp && !deleteOtpInput.trim()) {
      setDeleteError('يرجى إدخال رمز التحقق المرسل إلى بريدك الإلكتروني.');
      return;
    }

    confirmDeleteAccountRef.current = true;
    setIsDeletingAccount(true);
    try {
      const res = await fetch('/api/auth/delete-account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          userId: currentUser.id,
          username: currentUser.username,
          email: currentUser.email,
          password: deletePassword,
          otpCode: deleteOtpInput,
          totpCode: deleteTotpCode.trim() || undefined,
          fax_number: deleteHoneypot
        })
      });
      const data = await res.json().catch(() => ({}));
      if (data?.requires2FA) {
        setDeleteRequires2FA(true);
        setDeleteError(data?.message || 'يرجى إدخال رمز التحقق الثنائي (2FA) أو رمز الاسترداد لإتمام الحذف.');
        return;
      }
      if (!res.ok || data.success === false) {
        if (data.retryAfter) {
          setDeleteOtpCooldown(Number(data.retryAfter) || 60);
        }
        setDeleteError(data.message || 'تعذر حذف الحساب. يرجى التحقق من البيانات والمحاولة مجدداً.');
        return;
      }

      setIsDeleteAccountModalOpen(false);
      if (onAccountDeleted) {
        onAccountDeleted(currentUser);
      } else if (onLogout) {
        onLogout();
      }
    } catch {
      setDeleteError('حدث خطأ في الاتصال بالخادم أثناء حذف الحساب. لم يتم حذف حسابك، يرجى المحاولة مرة أخرى.');
    } finally {
      setIsDeletingAccount(false);
      confirmDeleteAccountRef.current = false;
    }
  };

  // Handle File Upload from device (resizes & converts raster avatars to WebP)
  const processImageFile = async (file: File) => {
    setAvatarUploadError(null);
    setIsCompressingAvatar(true);
    try {
      const compressed = await compressImageToWebP(file, {
        maxDimension: 512,
        quality: 0.82,
        maxInputBytes: 6 * 1024 * 1024,
        maxGifBytes: 700 * 1024,
        targetMaxOutputBytes: 150 * 1024,
      });
      setTempAvatar(compressed.dataUrl);
    } catch (err: any) {
      setAvatarUploadError(err?.message || 'يرجى اختيار ملف صورة صالح بتنسيق (PNG, JPG, JPEG, WEBP, AVIF, GIF).');
    } finally {
      setIsCompressingAvatar(false);
    }
  };

  // Direct fast upload from file input without opening modal
  const handleDirectFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input value so same file can be re-selected if needed
    e.target.value = '';
    if (!file) return;

    setAvatarUploadError(null);
    setIsCompressingAvatar(true);
    try {
      const compressed = await compressImageToWebP(file, {
        maxDimension: 512,
        quality: 0.82,
        maxInputBytes: 6 * 1024 * 1024,
        maxGifBytes: 700 * 1024,
        targetMaxOutputBytes: 150 * 1024,
      });
      setAvatar(compressed.dataUrl);
      setTempAvatar(compressed.dataUrl);
      onUpdateProfile({ avatar: compressed.dataUrl });
      setAvatarToast(true);
      setTimeout(() => setAvatarToast(false), 3500);
    } catch (err: any) {
      setAvatarUploadError(err?.message || 'يرجى اختيار ملف صورة صالح بتنسيق (PNG, JPG, JPEG, WEBP, AVIF, GIF).');
    } finally {
      setIsCompressingAvatar(false);
    }
  };

  // Save selected avatar
  const handleSaveAvatar = (avatarToSave?: string) => {
    const chosen = avatarToSave || tempAvatar;
    if (!chosen || !chosen.trim()) {
      setAvatarUploadError('يرجى اختيار أو رفع صورة أولاً.');
      return;
    }

    setAvatar(chosen);
    onUpdateProfile({ avatar: chosen });
    setIsAvatarModalOpen(false);
    setAvatarToast(true);
    setTimeout(() => setAvatarToast(false), 3500);
  };

  // Password strength calculation
  const getPasswordStrength = (pwd: string) => {
    if (!pwd) return 0;
    let score = 0;
    if (pwd.length >= 8) score += 25;
    if (/[A-Z]/.test(pwd)) score += 25;
    if (/[0-9]/.test(pwd)) score += 25;
    if (/[^A-Za-z0-9]/.test(pwd)) score += 25;
    return score;
  };
  const pwdStrength = getPasswordStrength(newPassword);

  // Save Personal Info with Uniqueness Check
  const handleSaveInfo = (e: React.FormEvent) => {
    e.preventDefault();
    setInfoError(null);
    setInfoSuccess(false);

    const rawUsername = username.trim();
    const rawEmail = email.trim();

    if (/\s/.test(username)) {
      setInfoError('اسم المستخدم يجب أن يكون متصلاً دائماً وبدون مسافات.');
      return;
    }

    if (!/^[a-zA-Z0-9_.-]+$/.test(rawUsername)) {
      setInfoError('اسم المستخدم يمكن أن يحتوي فقط على أحرف إنجليزية، أرقام، والرموز (_ . -).');
      return;
    }

    const cleanUsername = rawUsername.toLowerCase();
    const currentEmailCanon = canonicalizeEmail(currentUser.email || '');
    const cleanEmail = rawEmail.toLowerCase();
    const canonEmail = canonicalizeEmail(rawEmail);

    // Check username uniqueness if changed
    if (cleanUsername !== currentUser.username.toLowerCase()) {
      if (registeredUsernames.some(un => un.trim().toLowerCase() === cleanUsername)) {
        setInfoError('اسم المستخدم هذا محجوز بالفعل لمستخدم آخر، يرجى اختيار اسم متاح.');
        return;
      }
    }

    // Check email format and uniqueness if changed
    if (canonEmail !== currentEmailCanon) {
      const emailCheck = validateEmailFormat(rawEmail);
      if (!emailCheck.valid) {
        setInfoError(emailCheck.reason || 'صيغة البريد الإلكتروني غير صالحة.');
        return;
      }
      if (registeredEmails.some(em => canonicalizeEmail(em) === canonEmail)) {
        setInfoError('هذا البريد الإلكتروني مسجل مسبقاً بحساب آخر.');
        return;
      }
    }

    if (cleanUsername.length < 3) {
      setInfoError('اسم المستخدم يجب ألا يقل عن 3 أحرف.');
      return;
    }

    // Check if email has changed: Request server-side OTP sent to CURRENT (OLD) email!
    if (canonEmail !== currentEmailCanon) {
      if (isSendingEmailChangeOtp || emailChangeRequestRef.current) return;
      emailChangeRequestRef.current = true;
      setPendingNewEmail(cleanEmail);
      setIsSendingEmailChangeOtp(true);
      setEmailChangeOtp('');
      setEmailChangeDevOtp(null);
      setEmailChangeOtpError(null);
      setEmailChangeOtpNotice(null);
      setEmailChangeRequiresPassword(false);
      setEmailChangePassword('');
      setIsEmailChangeModalOpen(true);

      fetch('/api/auth/change-email/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ newEmail: cleanEmail })
      })
        .then(async res => {
          const data = await res.json().catch(() => ({}));
          if (!res.ok || data?.success === false) {
            if (data?.remainingSeconds) setEmailChangeOtpCooldown(Number(data.remainingSeconds) || 60);
            if (data?.requiresPassword) setEmailChangeRequiresPassword(true);
            setEmailChangeOtpError(data?.message || 'تعذر إرسال رمز التحقق إلى بريدك الإلكتروني.');
            setEmailChangeOtpNotice(null);
          } else {
            setEmailChangeRequiresPassword(false);
            setEmailChangeOtpCooldown(Number(data?.cooldownSeconds) || 60);
            setEmailChangeDevOtp(typeof data?.devPreviewCode === 'string' ? data.devPreviewCode : null);
            setEmailChangeOtpNotice(data?.message || 'تم إرسال رمز التحقق إلى بريدك الإلكتروني.');
            setEmailChangeOtpError(null);
          }
        })
        .catch(() => {
          setEmailChangeOtpError('تعذر الاتصال بالخادم لإرسال رمز التحقق.');
          setEmailChangeOtpNotice(null);
        })
        .finally(() => {
          setIsSendingEmailChangeOtp(false);
          emailChangeRequestRef.current = false;
        });

      return;
    }

    onUpdateProfile({
      displayName: displayName.trim(),
      username: cleanUsername,
      bio: bio.trim(),
      avatar: avatar
    });

    setInfoSuccess(true);
    setTimeout(() => setInfoSuccess(false), 3000);
  };

  // Confirm email change via server OTP verification
  const handleConfirmEmailChange = async () => {
    if (emailChangeConfirmRef.current) return;
    setEmailChangeOtpError(null);
    const trimmed = emailChangeOtp.trim();
    if (!trimmed) {
      setEmailChangeOtpError('يرجى إدخال رمز التحقق المكون من 6 أرقام.');
      return;
    }

    emailChangeConfirmRef.current = true;
    try {
      const res = await fetch('/api/auth/change-email/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ otpCode: trimmed })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false || !data?.user) {
        setEmailChangeOtpError(data?.message || 'رمز التحقق غير صحيح أو منتهي الصلاحية.');
        return;
      }

      const oldEmail = currentUser.email;
      const updatedUser = data.user as User;

      const nextEmailVerified = Boolean(updatedUser.isEmailVerified);
      if (onAuthUserUpdated) {
        onAuthUserUpdated(updatedUser, { newEmail: updatedUser.email });
      } else {
        onUpdateProfile({
          email: updatedUser.email,
          isEmailVerified: nextEmailVerified
        });
      }

      // Send confirmation notices best-effort
      sendSecurityAlertEmail({
        email: updatedUser.email,
        username: displayName.trim() || currentUser.displayName,
        actionType: 'email_changed',
        oldEmail,
        newEmail: updatedUser.email
      }).catch(() => {});

      if (oldEmail && oldEmail !== updatedUser.email) {
        sendSecurityAlertEmail({
          email: oldEmail,
          username: currentUser.displayName,
          actionType: 'email_changed',
          oldEmail,
          newEmail: updatedUser.email
        }).catch(() => {});
      }

      setIsEmailVerifiedState(nextEmailVerified);
      setIsEmailChangeModalOpen(false);
      setEmailChangeDevOtp(null);
      setEmailChangeRequiresPassword(false);
      setEmailChangePassword('');
      setEmail(updatedUser.email);
      setInfoSuccess(true);
      setTimeout(() => setInfoSuccess(false), 3500);
    } catch {
      setEmailChangeOtpError('تعذر الاتصال بالخادم لتأكيد تغيير البريد الإلكتروني.');
    } finally {
      emailChangeConfirmRef.current = false;
    }
  };

  const handleResendEmailChangeOtp = async () => {
    if (!pendingNewEmail || isSendingEmailChangeOtp || emailChangeRequestRef.current) return;
    if (emailChangeOtpCooldown > 0) {
      setEmailChangeOtpNotice(`يرجى الانتظار ${emailChangeOtpCooldown} ثانية قبل إعادة إرسال رمز جديد.`);
      return;
    }
    emailChangeRequestRef.current = true;
    setIsSendingEmailChangeOtp(true);
    setEmailChangeOtpError(null);
    try {
      const body: Record<string, string> = { newEmail: pendingNewEmail };
      if (emailChangePassword) body.password = emailChangePassword;
      const res = await fetch('/api/auth/change-email/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        if (data?.remainingSeconds) setEmailChangeOtpCooldown(Number(data.remainingSeconds) || 60);
        if (data?.requiresPassword) setEmailChangeRequiresPassword(true);
        setEmailChangeOtpError(data?.message || 'تعذر إعادة إرسال رمز التحقق.');
        setEmailChangeOtpNotice(null);
      } else {
        setEmailChangeRequiresPassword(false);
        setEmailChangeOtpCooldown(Number(data?.cooldownSeconds) || 60);
        setEmailChangeDevOtp(typeof data?.devPreviewCode === 'string' ? data.devPreviewCode : null);
        setEmailChangeOtpNotice(data?.message || 'تمت إعادة إرسال رمز التحقق الأمني بنجاح.');
        setEmailChangeOtpError(null);
      }
    } catch {
      setEmailChangeOtpError('تعذر الاتصال بالخادم.');
      setEmailChangeOtpNotice(null);
    } finally {
      setIsSendingEmailChangeOtp(false);
      emailChangeRequestRef.current = false;
    }
  };

  // Save Security & Password via server-side scrypt verification & session rotation
  const handleSaveSecurity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saveSecurityRef.current) return;
    setSecurityError(null);
    setSecuritySuccess(false);

    const hasExistingPassword = Boolean(currentUser.hasPassword ?? currentUser.password);
    if (hasExistingPassword && !oldPassword) {
      setSecurityError('يرجى إدخال كلمة المرور الحالية لتأكيد هويتك.');
      return;
    }

    const pwCheck = validatePasswordStrength(newPassword, {
      username: currentUser.username,
      email: currentUser.email
    });
    if (!pwCheck.valid) {
      setSecurityError(pwCheck.reason || 'كلمة المرور الجديدة يجب أن تتكون من 8 إلى 64 حرفاً وتحتوي على أحرف وأرقام ورمز.');
      return;
    }
    if (hasExistingPassword && newPassword === oldPassword) {
      setSecurityError('كلمة المرور الجديدة لا يمكن أن تكون مطابقة لكلمة المرور الحالية.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setSecurityError('كلمة المرور وتأكيدها غير متطابقين.');
      return;
    }

    saveSecurityRef.current = true;
    try {
      const payload: Record<string, string> = {
        userId: currentUser.id,
        oldPassword,
        newPassword,
        confirmPassword
      };
      if (pwTotpCode.trim()) payload.totpCode = pwTotpCode.trim();
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (data?.requires2FA) {
        setPwRequires2FA(true);
        setSecurityError(data?.message || 'يرجى إدخال رمز التحقق الثنائي (2FA) لتأكيد تغيير كلمة المرور.');
        return;
      }
      if (!res.ok || data?.success === false || !data?.user) {
        setSecurityError(data?.message || 'تعذر تحديث كلمة المرور. يرجى التحقق من البيانات والمحاولة مجدداً.');
        return;
      }

      if (onAuthUserUpdated) {
        onAuthUserUpdated(data.user as User, { newPassword });
      } else {
        onUpdateProfile({ hasPassword: true });
      }

      setSecuritySuccess(true);
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwTotpCode('');
      setPwRequires2FA(false);
      setTimeout(() => setSecuritySuccess(false), 3500);
    } catch {
      setSecurityError('تعذر الاتصال بالخادم لتحديث كلمة المرور.');
    } finally {
      saveSecurityRef.current = false;
    }
  };

  const handleSendPwChangeEmailOtp = async () => {
    if (isSendingPwResetOtp || sendPwResetOtpRef.current) return;
    sendPwResetOtpRef.current = true;
    setSecurityError(null);
    setPwResetNotice(null);
    setIsSendingPwResetOtp(true);
    try {
      const res = await fetch('/api/auth/send-reset-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email: currentUser.email })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setSecurityError(data?.message || 'تعذر إرسال رمز الاستعادة إلى بريدك الإلكتروني.');
        return;
      }
      setPwResetStep('confirm');
      setPwResetDevCode(typeof data?.devPreviewCode === 'string' ? data.devPreviewCode : null);
      setPwResetNotice(data?.message || 'تم إرسال رمز إعادة التعيين إلى بريدك الإلكتروني.');
    } catch {
      setSecurityError('تعذر الاتصال بالخادم لإرسال الرمز.');
    } finally {
      setIsSendingPwResetOtp(false);
      sendPwResetOtpRef.current = false;
    }
  };

  const handleConfirmPwChangeEmailOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (confirmPwResetRef.current) return;
    setSecurityError(null);
    setSecuritySuccess(false);
    const otpNorm = normalizeOtpDigits(pwResetOtp);
    if (otpNorm.length !== 6) {
      setSecurityError('يرجى إدخال رمز التحقق المكون من 6 أرقام.');
      return;
    }
    const pwCheck = validatePasswordStrength(newPassword, { username: currentUser.username, email: currentUser.email });
    if (!pwCheck.valid) {
      setSecurityError(pwCheck.reason || 'كلمة المرور الجديدة ضعيفة.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setSecurityError('كلمة المرور وتأكيدها غير متطابقين.');
      return;
    }
    confirmPwResetRef.current = true;
    try {
      const payload: Record<string, string> = {
        email: currentUser.email,
        otpCode: otpNorm,
        newPassword,
        confirmPassword
      };
      if (pwTotpCode.trim()) payload.totpCode = pwTotpCode.trim();
      const res = await fetch('/api/auth/reset-password-with-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (data?.requires2FA) {
        setPwRequires2FA(true);
        setSecurityError(data?.message || 'يرجى إدخال رمز التحقق الثنائي (2FA) لإتمام التحديث.');
        return;
      }
      if (!res.ok || data?.success === false) {
        setSecurityError(data?.message || 'تعذر تغيير كلمة المرور عبر رمز البريد.');
        return;
      }
      setSecuritySuccess(true);
      setPwResetOtp('');
      setPwResetStep('send');
      setPwResetDevCode(null);
      setPwResetNotice(null);
      setNewPassword('');
      setConfirmPassword('');
      setPwTotpCode('');
      setPwRequires2FA(false);
      setTimeout(() => setSecuritySuccess(false), 3500);
    } catch {
      setSecurityError('تعذر الاتصال بالخادم لتحديث كلمة المرور.');
    } finally {
      confirmPwResetRef.current = false;
    }
  };

  const handleLoadSessions = async () => {
    const reqId = ++sessionsReqIdRef.current;
    setIsSessionsLoading(true);
    setSessionsMsg(null);
    try {
      const res = await fetch('/api/auth/sessions', { credentials: 'include' });
      const data = await res.json().catch(() => ({}));
      if (sessionsReqIdRef.current !== reqId) return;
      if (res.ok && Array.isArray(data?.sessions)) {
        setActiveSessions(data.sessions);
      }
    } catch {
      if (sessionsReqIdRef.current !== reqId) return;
      setSessionsMsg('تعذر تحميل الجلسات النشطة.');
    } finally {
      if (sessionsReqIdRef.current === reqId) {
        setIsSessionsLoading(false);
      }
    }
  };

  useEffect(() => {
    if (activeTab === 'security') {
      handleLoadSessions();
    }
  }, [activeTab]);

  const handleLogoutAllDevices = async () => {
    if (logoutAllRef.current) return;
    logoutAllRef.current = true;
    setSessionsMsg(null);
    try {
      const res = await fetch('/api/auth/logout-all', {
        method: 'POST',
        credentials: 'include'
      });
      if (res.ok) {
        setSessionsMsg('تم تسجيل الخروج من جميع الأجهزة الأخرى.');
        if (onImmediateLogout) onImmediateLogout();
        else if (onLogout) onLogout();
      }
    } catch {
      setSessionsMsg('تعذر تسجيل الخروج من جميع الأجهزة حالياً.');
    } finally {
      logoutAllRef.current = false;
    }
  };

  const handle2FASetup = async () => {
    if (is2FALoading || twoFactorOpRef.current) return;
    twoFactorOpRef.current = true;
    setTwoFactorErr(null);
    setTwoFactorMsg(null);
    setTwoFactorBackupCodes(null);
    setIs2FALoading(true);
    try {
      const res = await fetch('/api/auth/2fa/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ password: twoFactorPasswordInput || undefined })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        setTwoFactorErr(data?.message || 'تعذر تهيئة المصادقة الثنائية.');
        return;
      }
      setTwoFactorSetupData({ secret: data.secret, otpauthUrl: data.otpauthUrl });
      setTwoFactorMsg('أضف المفتاح التالي إلى تطبيق المصادقة ثم أدخل الرمز المكون من 6 أرقام للتفعيل.');
    } catch {
      setTwoFactorErr('تعذر الاتصال بالخادم.');
    } finally {
      setIs2FALoading(false);
      twoFactorOpRef.current = false;
    }
  };

  const handle2FAEnable = async () => {
    if (is2FALoading || twoFactorOpRef.current) return;
    twoFactorOpRef.current = true;
    setTwoFactorErr(null);
    setTwoFactorMsg(null);
    setIs2FALoading(true);
    try {
      const res = await fetch('/api/auth/2fa/enable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          password: twoFactorPasswordInput || undefined,
          totpCode: twoFactorCodeInput.trim()
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        setTwoFactorErr(data?.message || 'رمز التحقق غير صحيح.');
        return;
      }
      setTwoFactorSetupData(null);
      setTwoFactorCodeInput('');
      setTwoFactorPasswordInput('');
      if (Array.isArray(data?.backupCodes)) setTwoFactorBackupCodes(data.backupCodes);
      setTwoFactorMsg('تم تفعيل المصادقة الثنائية بنجاح! احتفظ برموز الاسترداد في مكان آمن.');
      if (onAuthUserUpdated && data?.user) onAuthUserUpdated(data.user as User);
      else onUpdateProfile({ twoFactorEnabled: true });
    } catch {
      setTwoFactorErr('تعذر الاتصال بالخادم.');
    } finally {
      setIs2FALoading(false);
      twoFactorOpRef.current = false;
    }
  };

  const handle2FADisable = async () => {
    if (is2FALoading || twoFactorOpRef.current) return;
    twoFactorOpRef.current = true;
    setTwoFactorErr(null);
    setTwoFactorMsg(null);
    setIs2FALoading(true);
    try {
      const res = await fetch('/api/auth/2fa/disable', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          password: twoFactorPasswordInput,
          totpCode: twoFactorCodeInput.trim()
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        setTwoFactorErr(data?.message || 'تعذر تعطيل المصادقة الثنائية.');
        return;
      }
      setTwoFactorBackupCodes(null);
      setTwoFactorCodeInput('');
      setTwoFactorPasswordInput('');
      setTwoFactorMsg('تم تعطيل المصادقة الثنائية بنجاح.');
      if (onAuthUserUpdated && data?.user) onAuthUserUpdated(data.user as User);
      else onUpdateProfile({ twoFactorEnabled: false });
    } catch {
      setTwoFactorErr('تعذر الاتصال بالخادم.');
    } finally {
      setIs2FALoading(false);
      twoFactorOpRef.current = false;
    }
  };

  const handleSaveSecurityLock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLockSaving || lockSaveRef.current) return;
    setLockErr(null);
    setLockMsg(null);
    if (!lockPin && !lockPattern) {
      setLockErr('يرجى إدخال رمز PIN (4-8 أرقام) أو نمط أمان (4 نقاط على الأقل).');
      return;
    }
    lockSaveRef.current = true;
    setIsLockSaving(true);
    try {
      const payload: Record<string, string> = { password: lockPassword };
      if (lockPin.trim()) payload.pinCode = lockPin.trim();
      if (lockPattern.trim()) payload.patternPath = lockPattern.trim();
      const res = await fetch('/api/auth/update-profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        setLockErr(data?.message || 'تعذر حفظ قفل الأمان. تحقق من كلمة المرور وصيغة الرمز/النمط.');
        return;
      }
      setLockPin('');
      setLockPattern('');
      setLockPassword('');
      setLockMsg('تم حفظ إعدادات قفل الأمان بنجاح على الخادم.');
      if (onAuthUserUpdated && data?.user) onAuthUserUpdated(data.user as User);
    } catch {
      setLockErr('تعذر الاتصال بالخادم.');
    } finally {
      setIsLockSaving(false);
      lockSaveRef.current = false;
    }
  };

  const handleSendEmailOtp = async () => {
    if (isSendingOtp || sendEmailVerifyOtpRef.current) return;
    if (emailVerifyOtpCooldown > 0) {
      setOtpServerMsg(`يرجى الانتظار ${emailVerifyOtpCooldown} ثانية قبل إعادة إرسال رمز جديد.`);
      setShowEmailVerifyModal(true);
      return;
    }
    sendEmailVerifyOtpRef.current = true;
    setIsSendingOtp(true);
    setEmailOtpError(null);
    setOtpServerMsg(null);
    setEmailVerifyDevOtp(null);

    try {
      const response = await fetch('/api/auth/email/send-verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({})
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || (data && data.success === false)) {
        if (data?.remainingSeconds) setEmailVerifyOtpCooldown(Number(data.remainingSeconds) || 60);
        setEmailOtpError(data?.message || 'تعذر إرسال رمز التحقق إلى بريدك الإلكتروني.');
        setOtpServerMsg(null);
      } else {
        setEmailVerifyOtpCooldown(Number(data?.cooldownSeconds) || 60);
        setEmailVerifyDevOtp(typeof data?.devPreviewCode === 'string' ? data.devPreviewCode : null);
        if (data?.message) setOtpServerMsg(data.message);
        setEmailOtpError(null);
      }
    } catch (err: any) {
      console.warn('Send email OTP error:', err);
      setEmailOtpError('تعذر الاتصال بخادم إرسال البريد الإلكتروني.');
      setOtpServerMsg(null);
    } finally {
      setIsSendingOtp(false);
      sendEmailVerifyOtpRef.current = false;
      setShowEmailVerifyModal(true);
    }
  };

  const handleVerifyEmailOtp = async () => {
    if (confirmEmailVerifyOtpRef.current) return;
    setEmailOtpError(null);
    const trimmed = emailOtp.trim();
    if (!trimmed) {
      setEmailOtpError('يرجى إدخال رمز التحقق المكون من 6 أرقام.');
      return;
    }
    confirmEmailVerifyOtpRef.current = true;
    try {
      const res = await fetch('/api/auth/email/confirm-verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ otpCode: trimmed })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false || !data?.user) {
        setEmailOtpError(data?.message || 'رمز التحقق غير صحيح أو منتهي الصلاحية.');
        return;
      }

      setIsEmailVerifiedState(true);
      setEmailVerifyDevOtp(null);
      if (onAuthUserUpdated) {
        onAuthUserUpdated(data.user as User);
      } else {
        onUpdateProfile({ isEmailVerified: true });
      }
      setEmailVerifySuccess(true);
      setTimeout(() => {
        setShowEmailVerifyModal(false);
        setEmailVerifySuccess(false);
        setEmailOtp('');
      }, 1500);
    } catch {
      setEmailOtpError('تعذر الاتصال بالخادم لتأكيد رمز التحقق.');
    } finally {
      confirmEmailVerifyOtpRef.current = false;
    }
  };

  // Save and Validate Credit Card with strict anti-dummy validation
  const handleSaveCard = (e: React.FormEvent) => {
    e.preventDefault();
    setCardError(null);
    setCardSuccess(false);

    // 1. Validate Card Number with Luhn Algorithm & anti-dummy check
    const cardValidation = validateCreditCardNumber(rawCardNumber);
    if (!cardValidation.isValid) {
      setCardError(cardValidation.errorMessage || 'رقم بطاقة الفيزا / ماستركارد غير صحيح أو فشل في فحص Luhn المصرفي.');
      return;
    }

    // 2. Validate Cardholder Name
    const holderValidation = validateCardHolder(cardHolder);
    if (!holderValidation.isValid) {
      setCardError(holderValidation.errorMessage || 'يرجى كتابة الاسم الثلاثي أو الثنائي كما هو مطبوع على البطاقة.');
      return;
    }

    // 3. Validate Expiry Date
    if (!validateCardExpiry(expiry)) {
      setCardError('تاريخ انتهاء صلاحية البطاقة غير صالح أو منتهي الصلاحية (MM/YY).');
      return;
    }

    // 4. Validate CVV
    if (!validateCardCVV(cvv)) {
      setCardError('رمز الأمان CVV غير صالح (يجب أن يتكون من 3 أرقام بنكية صحيحة).');
      return;
    }

    const sanitized = rawCardNumber.replace(/\D/g, '');
    const last4 = sanitized.slice(-4);
    const masked = `•••• •••• •••• ${last4}`;

    const newCard: SavedCard = {
      cardNumber: masked,
      cardHolder: cardHolder.trim().toUpperCase(),
      expiry: expiry.trim(),
      cardType: cardValidation.cardType === 'mastercard' ? 'mastercard' : 'visa',
      last4
    };

    const effectiveEmail = (currentUser.email || email || '').trim();
    if (!effectiveEmail) {
      setCardError('يرجى كتابة وتأكيد بريدك الإلكتروني أولاً في قسم البيانات الشخصية أعلاه قبل ربط أو تعديل وسيلة الدفع لاستلام رموز التحقق.');
      return;
    }

    // Request server-generated CSPRNG Email OTP before saving/updating the card
    if (isSendingCardOtp || cardOtpRequestRef.current) return;
    cardOtpRequestRef.current = true;
    setPendingCardData(newCard);
    setCardOtpAction('save');
    setCardOtpInput('');
    setCardOtpError(null);
    setCardOtpNotice(null);
    setIsSendingCardOtp(true);
    setIsCardOtpModalOpen(true);

    fetch('/api/auth/card-otp/request', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'save', card: newCard })
    })
      .then(async r => {
        const res = await r.json().catch(() => ({}));
        if (!r.ok || !res.success) {
          if (res.remainingSeconds) setCardOtpCooldown(Number(res.remainingSeconds) || 60);
          setCardOtpError(res.message || 'تعذر إرسال رمز الأمان إلى بريدك الإلكتروني. لحماية أموالك، لا يمكن اعتماد البطاقة دون التحقق من البريد.');
          setCardOtpNotice(null);
        } else {
          setCardOtpCooldown(Number(res.cooldownSeconds) || 60);
          setCardOtpNotice(res.message);
          setCardOtpError(null);
        }
      })
      .catch(() => {
        setCardOtpError('تعذر الاتصال بخادم إرسال البريد الإلكتروني. يرجى التأكد من اتصالك بالإنترنت والمحاولة لاحقاً.');
        setCardOtpNotice(null);
      })
      .finally(() => {
        setIsSendingCardOtp(false);
        cardOtpRequestRef.current = false;
      });
  };

  const handleRemoveCard = () => {
    if (!currentUser.savedCard) return;

    const effectiveEmail = (currentUser.email || email || '').trim();
    if (!effectiveEmail) {
      setCardError('يرجى التأكد من تسجيل بريدك الإلكتروني أولاً في الحساب لاستلام رمز تأكيد الحذف.');
      return;
    }

    // Request server-generated CSPRNG Email OTP before deleting the card
    if (isSendingCardOtp || cardOtpRequestRef.current) return;
    cardOtpRequestRef.current = true;
    setPendingCardData(null);
    setCardOtpAction('remove');
    setCardOtpInput('');
    setCardOtpError(null);
    setCardOtpNotice(null);
    setIsSendingCardOtp(true);
    setIsCardOtpModalOpen(true);

    fetch('/api/auth/card-otp/request', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'remove' })
    })
      .then(async r => {
        const res = await r.json().catch(() => ({}));
        if (!r.ok || !res.success) {
          if (res.remainingSeconds) setCardOtpCooldown(Number(res.remainingSeconds) || 60);
          setCardOtpError(res.message || 'تعذر إرسال رمز الأمان إلى بريدك الإلكتروني. لحماية حسابك، لا يمكن حذف البطاقة دون التحقق من البريد.');
          setCardOtpNotice(null);
        } else {
          setCardOtpCooldown(Number(res.cooldownSeconds) || 60);
          setCardOtpNotice(res.message);
          setCardOtpError(null);
        }
      })
      .catch(() => {
        setCardOtpError('تعذر الاتصال بخادم إرسال البريد الإلكتروني. يرجى التأكد من اتصالك بالإنترنت والمحاولة لاحقاً.');
        setCardOtpNotice(null);
      })
      .finally(() => {
        setIsSendingCardOtp(false);
        cardOtpRequestRef.current = false;
      });
  };

  const handleConfirmCardOtp = async () => {
    if (cardOtpConfirmRef.current) return;
    setCardOtpError(null);
    const trimmed = cardOtpInput.trim();
    if (!/^\d{6}$/.test(trimmed)) {
      setCardOtpError('يرجى إدخال رمز التحقق المكون من 6 أرقام المرسل إلى بريدك الإلكتروني.');
      return;
    }

    cardOtpConfirmRef.current = true;
    try {
      const r = await fetch('/api/auth/card-otp/verify', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otpCode: trimmed })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.success) {
        setCardOtpError(data.message || 'رمز التحقق غير صحيح أو منتهي الصلاحية.');
        return;
      }

      if (data.action === 'save' && data.savedCard) {
        const isUpdate = Boolean(currentUser.savedCard);
        const actionType = isUpdate ? 'card_updated' : 'card_added';

        onUpdateProfile({ savedCard: data.savedCard });
        setCardSuccess(true);
        setCardSecurityNotice('تم تأكيد واعتماد وسيلة الدفع بنجاح بعد التحقق من ملكيتك عبر البريد الإلكتروني.');

        const effectiveEmail = (currentUser.email || email || '').trim();
        if (effectiveEmail) {
          sendSecurityAlertEmail({
            email: effectiveEmail,
            username: displayName.trim() || currentUser.displayName,
            actionType,
            cardLast4: data.savedCard.last4,
            cardType: data.savedCard.cardType
          }).catch(() => {});
        }

        setTimeout(() => {
          setCardSuccess(false);
          setCardSecurityNotice(null);
        }, 7000);
      } else if (data.action === 'remove') {
        const last4 = currentUser.savedCard?.last4 || '****';
        onUpdateProfile({ savedCard: null });
        setRawCardNumber('');
        setCardHolder('');
        setExpiry('');
        setCvv('');
        setPendingCardData(null);
        setCardSuccess(false);
        setCardError(null);
        setCardSecurityNotice('تم تأكيد حذف وسيلة الدفع نهائياً بنجاح بعد التحقق من هويتك عبر البريد الإلكتروني.');

        const effectiveEmail = (currentUser.email || email || '').trim();
        if (effectiveEmail) {
          sendSecurityAlertEmail({
            email: effectiveEmail,
            username: displayName.trim() || currentUser.displayName,
            actionType: 'card_removed',
            cardLast4: last4
          }).catch(() => {});
        }

        setTimeout(() => setCardSecurityNotice(null), 7000);
      }

      setIsCardOtpModalOpen(false);
    } catch {
      setCardOtpError('تعذر الاتصال بالخادم للتحقق من الرمز. يرجى المحاولة لاحقاً.');
    } finally {
      cardOtpConfirmRef.current = false;
    }
  };

  const handleResendCardOtp = () => {
    if (isSendingCardOtp || cardOtpRequestRef.current) return;
    if (cardOtpCooldown > 0) {
      setCardOtpNotice(`يرجى الانتظار ${cardOtpCooldown} ثانية قبل إعادة إرسال رمز جديد.`);
      return;
    }
    cardOtpRequestRef.current = true;
    setIsSendingCardOtp(true);
    setCardOtpNotice(null);
    setCardOtpError(null);

    const payload = cardOtpAction === 'save' && pendingCardData
      ? { action: 'save', card: pendingCardData }
      : { action: 'remove' };

    fetch('/api/auth/card-otp/request', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
      .then(async r => {
        const res = await r.json().catch(() => ({}));
        if (!r.ok || !res.success) {
          if (res.remainingSeconds) setCardOtpCooldown(Number(res.remainingSeconds) || 60);
          setCardOtpError(res.message || 'تعذر إعادة إرسال رمز الأمان إلى بريدك الإلكتروني.');
          setCardOtpNotice(null);
        } else {
          setCardOtpCooldown(Number(res.cooldownSeconds) || 60);
          setCardOtpNotice('تمت إعادة إرسال رمز التحقق الأمني إلى بريدك الإلكتروني بنجاح.');
          setCardOtpError(null);
        }
      })
      .catch(() => {
        setCardOtpError('تعذر الاتصال بخادم إرسال البريد الإلكتروني.');
        setCardOtpNotice(null);
      })
      .finally(() => {
        setIsSendingCardOtp(false);
        cardOtpRequestRef.current = false;
      });
  };

  return (
    <div className="max-w-4xl mx-auto pb-16 animate-fadeIn space-y-6">
      
      {/* Executive Profile Header Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl overflow-hidden shadow-sm">
        {/* Cover Banner */}
        <div className="h-36 bg-gradient-to-r from-indigo-700 via-indigo-600 to-emerald-600 relative">
          <div className="absolute top-3 left-3 bg-black/40 backdrop-blur-md text-white text-[11px] font-bold px-3 py-1 rounded-full flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>حساب موثق</span>
          </div>
        </div>

        {/* User Info Row */}
        <div className="px-6 pb-6 pt-0 relative">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 -mt-14 mb-4">
            <div className="flex items-end gap-4">
              <div className="relative group shrink-0">
                <ImageWithSkeleton
                  src={getSafeMediaUrl(avatar)}
                  alt={currentUser.displayName}
                  className="w-24 h-24 rounded-2xl ring-4 ring-white dark:ring-slate-900 shadow-md bg-white dark:bg-slate-900 shrink-0"
                  mediaClassName="object-cover group-hover:brightness-95 transition"
                />
                <button
                  type="button"
                  onClick={() => {
                    setTempAvatar(avatar);
                    setIsAvatarModalOpen(true);
                  }}
                  title="تغيير الصورة الشخصية"
                  className="absolute -bottom-1 -left-1 p-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl shadow-lg border-2 border-white dark:border-slate-900 transition flex items-center justify-center cursor-pointer hover:scale-105 active:scale-95"
                >
                  <Camera className="w-4 h-4" />
                </button>
              </div>
              <div className="mb-1">
                <div className="flex items-center gap-2">
                  <h1 className="text-xl font-black text-slate-900 dark:text-white">
                    {currentUser.displayName}
                  </h1>
                  <span title="بائع معتمد بهوية موثقة" className="inline-flex">
                    <BadgeCheck className="w-5 h-5 text-emerald-500" />
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                  @{currentUser.username} • عضو منذ {currentUser.joinedDate}
                </p>
              </div>
            </div>

            {/* Quick Stats Badges & Logout */}
            <div className="flex items-center gap-2">
              <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-900/70 px-3 py-1.5 rounded-xl text-center">
                <span className="text-[10px] text-amber-700 dark:text-amber-400 font-bold block">تقييمك كبائع</span>
                {currentUser.sellerReviewsCount && currentUser.sellerReviewsCount > 0 ? (
                  <span className="text-sm font-black text-amber-600 dark:text-amber-400 flex items-center justify-center gap-1">
                    <Star className="w-3.5 h-3.5 fill-amber-400" />
                    {currentUser.sellerRating}
                  </span>
                ) : (
                  <span className="text-xs font-bold text-slate-400 mt-0.5 block">
                    لا توجد تقييمات
                  </span>
                )}
              </div>

              {onLogout && (
                <button
                  onClick={onLogout}
                  title="تسجيل الخروج من الحساب"
                  className="px-3 py-2 bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 dark:hover:bg-rose-900/60 border border-rose-200 dark:border-rose-900 text-rose-600 dark:text-rose-400 rounded-xl text-xs font-bold transition flex items-center gap-1.5"
                >
                  <LogOut className="w-4 h-4" />
                  <span className="hidden sm:inline">تسجيل الخروج</span>
                </button>
              )}
            </div>
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
            {currentUser.bio || 'لا توجد نبذة تعريفية مضافة بعد.'}
          </p>
        </div>

        {/* Tabs Bar */}
        <div className="flex items-center gap-2 px-4 sm:px-6 border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/50 overflow-x-auto text-xs font-bold scrollbar-none">
          <button
            onClick={() => setActiveTab('my-posts')}
            className={`py-3 px-3.5 border-b-2 transition whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'my-posts'
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <FileText className="w-4 h-4" />
            <span>منشوراتي ({myPosts.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('my-products')}
            className={`py-3 px-3.5 border-b-2 transition whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'my-products'
                ? 'border-emerald-600 text-emerald-600 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Store className="w-4 h-4" />
            <span>منتجاتي المعروضة ({myProducts.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('info')}
            className={`py-3 px-3.5 border-b-2 transition whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'info'
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <UserIcon className="w-4 h-4" />
            <span>المعلومات الشخصية</span>
          </button>

          <button
            onClick={() => setActiveTab('security')}
            className={`py-3 px-3.5 border-b-2 transition whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'security'
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Lock className="w-4 h-4" />
            <span>الأمان وكلمة المرور</span>
          </button>

          <button
            onClick={() => setActiveTab('payment')}
            className={`py-3 px-3.5 border-b-2 transition whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'payment'
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <CreditCard className="w-4 h-4" />
            <span>بطاقة الفيزا / ماستركارد</span>
          </button>

          <button
            onClick={() => setActiveTab('stats')}
            className={`py-3 px-3.5 border-b-2 transition whitespace-nowrap flex items-center gap-1.5 ${
              activeTab === 'stats'
                ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Star className="w-4 h-4" />
            <span>إحصائيات البائع والضمان</span>
          </button>
        </div>
      </div>

      {/* TAB: MY POSTS (منشوراتي في قسم المجتمع) */}
      {activeTab === 'my-posts' && (
        <div className="space-y-6">
          {/* Top Banner & Stats */}
          <div className="bg-gradient-to-r from-indigo-700 via-indigo-600 to-purple-700 rounded-3xl p-6 text-white shadow-md relative overflow-hidden">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 relative z-10">
              <div>
                <div className="inline-flex items-center gap-2 bg-white/20 backdrop-blur-md px-3 py-1 rounded-full text-xs font-bold text-indigo-100 mb-2 border border-white/20">
                  <Globe className="w-3.5 h-3.5" />
                  <span>منشوراتي في مجتمع سوشيال كارت</span>
                </div>
                <h3 className="text-xl font-bold">إدارة المنشورات والمحتوى الخاص بك</h3>
                <p className="text-xs text-indigo-100 mt-1 max-w-xl">
                  هنا تجد جميع المنشورات والتحديثات التي شاركتها مع المجتمع مع إحصائيات التفاعل وإمكانية إدارتها أو حذفها.
                </p>
              </div>
              <button
                onClick={onOpenCreatePost}
                className="bg-white text-indigo-700 hover:bg-indigo-50 font-bold px-4 py-2.5 rounded-xl text-xs shadow-md transition flex items-center justify-center gap-2 shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>+ إنشاء منشور جديد</span>
              </button>
            </div>

            {/* Quick Metrics Bar */}
            <div className="grid grid-cols-3 gap-3 mt-6 pt-4 border-t border-white/20 text-center">
              <div className="bg-white/10 backdrop-blur-sm rounded-xl p-3 border border-white/15">
                {isPostsLoading && myPosts.length === 0 ? (
                  <Skeleton className="h-6 w-10 mx-auto mb-1 rounded-full bg-white/30 dark:bg-white/25" />
                ) : (
                  <span className="text-xl font-black block">{myPosts.length}</span>
                )}
                <span className="text-[11px] text-indigo-100">إجمالي منشوراتي</span>
              </div>
              <div className="bg-white/10 backdrop-blur-sm rounded-xl p-3 border border-white/15">
                {isPostsLoading && myPosts.length === 0 ? (
                  <Skeleton className="h-6 w-10 mx-auto mb-1 rounded-full bg-white/30 dark:bg-white/25" />
                ) : (
                  <span className="text-xl font-black block">{totalLikesReceived}</span>
                )}
                <span className="text-[11px] text-indigo-100">إعجاب تم حصده ❤️</span>
              </div>
              <div className="bg-white/10 backdrop-blur-sm rounded-xl p-3 border border-white/15">
                {isPostsLoading && myPosts.length === 0 ? (
                  <Skeleton className="h-6 w-10 mx-auto mb-1 rounded-full bg-white/30 dark:bg-white/25" />
                ) : (
                  <span className="text-xl font-black block">{totalCommentsReceived}</span>
                )}
                <span className="text-[11px] text-indigo-100">تعليق ومناقشة 💬</span>
              </div>
            </div>
          </div>

          {/* Posts Grid or Empty State */}
          {isPostsLoading && myPosts.length === 0 ? (
            <div aria-busy="true" className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <PostCardSkeleton />
              <PostCardSkeleton />
            </div>
          ) : myPosts.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-10 text-center shadow-xs">
              <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-100 dark:border-indigo-900 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
                <FileText className="w-8 h-8" />
              </div>
              <h4 className="text-base font-bold text-slate-900 dark:text-white mb-1">
                لم تقم بنشر أي منشور بعد
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto mb-6 leading-relaxed">
                شارك أفكارك، نصائحك، أو عينات من أعمالك البرمجية والتصميمية وتفاعل مع مجتمع المبدعين والمطورين. المنشورات تحفظ دائماً في الموقع.
              </p>
              <button
                onClick={onOpenCreatePost}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-xs shadow-md transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>نشر أول منشور في المجتمع</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {myPosts.map((post) => (
                <div
                  key={post.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm hover:shadow-md transition flex flex-col justify-between space-y-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400 text-[11px]">{formatRelativeTime(post.createdAt, post.id)}</span>
                      <span className="bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 font-bold px-2 py-0.5 rounded-md text-[10px]">
                        منشور نشط
                      </span>
                    </div>

                    {/* Media Preview if available - Fixed dimensions and clean video/image preview */}
                    {post.media && post.media.length > 0 && (
                      <div
                        onClick={() => {
                          setLightboxState({
                            isOpen: true,
                            mediaList: post.media,
                            initialIndex: 0,
                            title: post.title,
                            author: {
                              displayName: currentUser.displayName,
                              avatar: currentUser.avatar,
                              username: currentUser.username
                            }
                          });
                        }}
                        className="relative aspect-[16/10] w-full rounded-xl overflow-hidden bg-slate-950 cursor-pointer group select-none shadow-sm"
                        title="انقر لتشغيل الفيديو أو معاينة الصورة بالحجم الكامل"
                      >
                        {post.media[0].type === 'video' || isVideoUrl(post.media[0].url) ? (
                          <div className="w-full h-full relative">
                            <VideoWithSkeleton
                              src={getSafeVideoPreviewUrl(post.media[0].url)}
                              preload="metadata"
                              muted
                              playsInline
                              className="w-full h-full"
                              skeletonClassName="bg-slate-800/80"
                            />
                            <div className="absolute inset-0 bg-black/25 group-hover:bg-black/40 flex items-center justify-center transition pointer-events-none">
                              <div className="w-11 h-11 rounded-full bg-slate-900/80 backdrop-blur-md text-white flex items-center justify-center shadow-xl border border-white/20 group-hover:scale-110 transition">
                                <Play className="w-5 h-5 fill-white translate-x-0.5" />
                              </div>
                            </div>
                            <span className="absolute top-2.5 right-2.5 bg-slate-900/85 backdrop-blur-md text-white text-[10px] font-bold px-2 py-0.5 rounded-md flex items-center gap-1 border border-white/10 shadow-sm">
                              <Play className="w-3 h-3 fill-white" />
                              <span>فيديو</span>
                            </span>
                          </div>
                        ) : (
                          <ImageWithSkeleton
                            src={getSafeMediaUrl(post.media[0].url)}
                            alt={post.title}
                            className="w-full h-full"
                            mediaClassName="object-cover group-hover:scale-105 transition duration-300"
                            skeletonClassName="bg-slate-800/80 dark:bg-slate-800/80"
                          />
                        )}
                        {post.media.length > 1 && (
                          <span className="absolute bottom-2.5 left-2.5 bg-black/75 backdrop-blur-xs text-white text-[10px] font-bold px-2.5 py-0.5 rounded-full border border-white/15">
                            +{post.media.length - 1} وسائط
                          </span>
                        )}
                      </div>
                    )}

                    <h4 className="font-bold text-sm text-slate-900 dark:text-white line-clamp-1">
                      {post.title}
                    </h4>
                    <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                      {post.description}
                    </p>

                    {/* Tags */}
                    {post.tags && post.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {post.tags.map((tag, idx) => (
                          <span
                            key={idx}
                            className="text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 px-2 py-0.5 rounded-md"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Footer stats & delete button */}
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-3 text-slate-500 dark:text-slate-400">
                      <span className="flex items-center gap-1">
                        <Heart className="w-3.5 h-3.5 text-rose-500 fill-rose-500" />
                        <span className="font-bold">{getPostLikesCount(post)}</span>
                      </span>
                      <span className="flex items-center gap-1">
                        <MessageCircle className="w-3.5 h-3.5 text-indigo-500" />
                        <span className="font-bold">{post.comments?.length || 0}</span>
                      </span>
                      <span className="flex items-center gap-1">
                        <Share2 className="w-3.5 h-3.5 text-emerald-500" />
                        <span className="font-bold">{post.sharesCount || 0}</span>
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {onNavigateToFeed && (
                        <button
                          onClick={onNavigateToFeed}
                          title="عرض في المجتمع"
                          className="px-2.5 py-1 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 rounded-lg transition text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>عرض</span>
                        </button>
                      )}
                      <button
                        onClick={() => setDeleteConfirmTarget({ type: 'post', id: post.id, title: post.title })}
                        title="حذف هذا المنشور"
                        className="px-2.5 py-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg transition flex items-center gap-1 text-[11px] font-bold cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف</span>
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB: MY PRODUCTS (منتجاتي المعروضة في قسم المتجر) */}
      {activeTab === 'my-products' && (
        <div className="space-y-6">
          {/* Top Banner & Stats */}
          <div className="bg-gradient-to-r from-emerald-700 via-teal-700 to-indigo-800 rounded-3xl p-6 text-white shadow-md relative overflow-hidden">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 relative z-10">
              <div>
                <div className="inline-flex items-center gap-2 bg-emerald-400/20 backdrop-blur-md px-3 py-1 rounded-full text-xs font-bold text-emerald-200 mb-2 border border-emerald-300/30">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
                  <span>منتجاتي المعروضة للبيع مع حماية Escrow</span>
                </div>
                <h3 className="text-xl font-bold">لوحة إدارة منتجاتك الرقمية في المتجر</h3>
                <p className="text-xs text-emerald-100 mt-1 max-w-xl">
                  تتبع منتجاتك الرقمية المعروضة، الأسعار، حجم المبيعات، ومحفظة الضمان المالي المخصصة للبائعين. جميع المنتجات تحفظ دائماً في الموقع.
                </p>
              </div>
              <button
                onClick={onOpenCreateProduct}
                className="bg-amber-400 hover:bg-amber-500 text-slate-900 font-bold px-4 py-2.5 rounded-xl text-xs shadow-md transition flex items-center justify-center gap-2 shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>+ عرض منتج جديد للبيع</span>
              </button>
            </div>

            {/* Quick Metrics Bar */}
            <div className="grid grid-cols-3 gap-3 mt-6 pt-4 border-t border-white/20 text-center">
              <div className="bg-white/10 backdrop-blur-sm rounded-xl p-3 border border-white/15">
                {isProductsLoading && myProducts.length === 0 ? (
                  <Skeleton className="h-6 w-10 mx-auto mb-1 rounded-full bg-white/30 dark:bg-white/25" />
                ) : (
                  <span className="text-xl font-black block">{myProducts.length}</span>
                )}
                <span className="text-[11px] text-emerald-100">منتجات معروضة</span>
              </div>
              <div className="bg-white/10 backdrop-blur-sm rounded-xl p-3 border border-white/15">
                {isProductsLoading && myProducts.length === 0 ? (
                  <Skeleton className="h-6 w-10 mx-auto mb-1 rounded-full bg-white/30 dark:bg-white/25" />
                ) : (
                  <span className="text-xl font-black block">{totalProductSales}</span>
                )}
                <span className="text-[11px] text-emerald-100">إجمالي المبيعات 📦</span>
              </div>
              <div className="bg-white/10 backdrop-blur-sm rounded-xl p-3 border border-white/15">
                {isProductsLoading && myProducts.length === 0 ? (
                  <Skeleton className="h-6 w-14 mx-auto mb-1 rounded-full bg-white/30 dark:bg-white/25" />
                ) : (
                  <span className="text-xl font-black block">${totalRevenue.toFixed(2)}</span>
                )}
                <span className="text-[11px] text-emerald-100">الأرباح المحققة 💵</span>
              </div>
            </div>
          </div>

          {/* Products Grid or Empty State */}
          {isProductsLoading && myProducts.length === 0 ? (
            <div aria-busy="true" className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <ProductCardSkeleton />
              <ProductCardSkeleton />
            </div>
          ) : myProducts.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-10 text-center shadow-xs">
              <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-100 dark:border-emerald-900 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
                <Store className="w-8 h-8" />
              </div>
              <h4 className="text-base font-bold text-slate-900 dark:text-white mb-1">
                لم تقم بعرض أي منتج رقمي للبيع حتى الآن
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto mb-6 leading-relaxed">
                ابدأ بتحويل مهاراتك وأكوادك وتصاميمك إلى دخل مالي. أضف منتجك الرقمي الآن مع حماية الضمان وتأمين الملفات.
              </p>
              <button
                onClick={onOpenCreateProduct}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl text-xs shadow-md transition cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة أول منتج للبيع في المتجر</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {myProducts.map((prod) => (
                <div
                  key={prod.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm hover:shadow-md transition flex flex-col justify-between space-y-3"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold px-2 py-0.5 rounded-md text-[10px]">
                        {prod.category}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[10px] text-emerald-600 dark:text-emerald-400 font-bold bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 rounded-md">
                        <ShieldCheck className="w-3 h-3" />
                        ضمان Escrow مفعّل
                      </span>
                    </div>

                    {/* Product Preview Image/Video with correct aspect ratio and full video support */}
                    <div
                      onClick={() => {
                        if (prod.media && prod.media.length > 0) {
                          setLightboxState({
                            isOpen: true,
                            mediaList: prod.media,
                            initialIndex: 0,
                            title: prod.title,
                            author: {
                              displayName: currentUser.displayName,
                              avatar: currentUser.avatar,
                              username: currentUser.username
                            }
                          });
                        }
                      }}
                      className="relative aspect-[16/10] w-full rounded-xl overflow-hidden bg-slate-950 cursor-pointer group select-none shadow-sm"
                      title="انقر لمعاينة الصور أو الفيديو بالحجم الكامل"
                    >
                      {prod.media && prod.media.length > 0 ? (
                        prod.media[0].type === 'video' || isVideoUrl(prod.media[0].url) ? (
                          <div className="w-full h-full relative">
                            <VideoWithSkeleton
                              src={getSafeVideoPreviewUrl(prod.media[0].url)}
                              preload="metadata"
                              muted
                              playsInline
                              className="w-full h-full"
                              skeletonClassName="bg-slate-800/80"
                            />
                            <div className="absolute inset-0 bg-black/25 group-hover:bg-black/40 flex items-center justify-center transition pointer-events-none">
                              <div className="w-11 h-11 rounded-full bg-slate-900/80 backdrop-blur-md text-white flex items-center justify-center shadow-xl border border-white/20 group-hover:scale-110 transition">
                                <Play className="w-5 h-5 fill-white translate-x-0.5" />
                              </div>
                            </div>
                            <span className="absolute top-2.5 right-2.5 bg-slate-900/85 backdrop-blur-md text-white text-[10px] font-bold px-2 py-0.5 rounded-md flex items-center gap-1 border border-white/10 shadow-sm">
                              <Play className="w-3 h-3 fill-white" />
                              <span>فيديو</span>
                            </span>
                          </div>
                        ) : (
                          <ImageWithSkeleton
                            src={getSafeMediaUrl(prod.media[0].url)}
                            alt={prod.title}
                            className="w-full h-full"
                            mediaClassName="object-cover group-hover:scale-105 transition duration-300"
                            skeletonClassName="bg-slate-800/80 dark:bg-slate-800/80"
                          />
                        )
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center bg-slate-100 dark:bg-slate-800 text-slate-400 gap-1.5">
                          <Package className="w-8 h-8" />
                          <span className="text-[10px] font-bold">لا توجد وسائط</span>
                        </div>
                      )}

                      {/* Overlaid Price */}
                      <div className="absolute bottom-2.5 right-2.5 bg-slate-900/85 backdrop-blur-md text-white px-2.5 py-1 rounded-lg text-xs font-black border border-white/10 shadow-md">
                        ${prod.price} {prod.originalPrice && <span className="line-through text-slate-400 text-[10px] font-normal ml-1">${prod.originalPrice}</span>}
                      </div>

                      {prod.media && prod.media.length > 1 && (
                        <span className="absolute bottom-2.5 left-2.5 bg-black/75 backdrop-blur-xs text-white text-[10px] font-bold px-2.5 py-0.5 rounded-full border border-white/15">
                          +{prod.media.length - 1} وسائط
                        </span>
                      )}
                    </div>

                    <h4 className="font-bold text-sm text-slate-900 dark:text-white line-clamp-1">
                      {prod.title}
                    </h4>
                    <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                      {prod.description}
                    </p>

                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                      <span>الحجم: {prod.downloadSize || 'ملف رقمي'}</span>
                      <span>المبيعات: {prod.salesCount} مرة</span>
                      <span>⭐ {prod.seller?.rating || 5.0}</span>
                    </div>
                  </div>

                  {/* Footer actions */}
                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                    <span className="text-[10px] text-slate-400">{formatRelativeTime(prod.createdAt, prod.id)}</span>
                    <div className="flex items-center gap-1.5">
                      {onNavigateToMarket && (
                        <button
                          onClick={onNavigateToMarket}
                          title="عرض في المتجر"
                          className="px-2.5 py-1 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 rounded-lg transition text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>عرض</span>
                        </button>
                      )}
                      <button
                        type="button"
                        data-testid={`delete-product-${prod.id}`}
                        onClick={() => setDeleteConfirmTarget({ type: 'product', id: prod.id, title: prod.title })}
                        title="حذف هذا المنتج من المتجر"
                        className="px-2.5 py-1 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg transition flex items-center gap-1 text-[11px] font-bold cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف</span>
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 1: Personal Info & Email (Includes Uniqueness Checking) */}
      {activeTab === 'info' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">تعديل البيانات الأساسية والصورة</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                يمكنك تحديث صورتك الشخصية، الاسم، واسم المستخدم والبريد الإلكتروني المعتمد
              </p>
            </div>
          </div>

          {/* Dedicated Profile Picture Section */}
          <div className="p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3.5 w-full sm:w-auto">
              <div className="relative shrink-0">
                <ImageWithSkeleton
                  src={getSafeMediaUrl(avatar)}
                  alt={currentUser.displayName}
                  className="w-16 h-16 rounded-2xl ring-2 ring-indigo-500/40 shadow-sm"
                />
                <button
                  type="button"
                  onClick={() => {
                    setTempAvatar(avatar);
                    setIsAvatarModalOpen(true);
                  }}
                  className="absolute -bottom-1 -left-1 p-1.5 bg-indigo-600 text-white rounded-lg shadow-sm border border-white dark:border-slate-800 hover:bg-indigo-700 transition cursor-pointer"
                  title="تعديل الصورة الشخصية"
                >
                  <Camera className="w-3.5 h-3.5" />
                </button>
              </div>
              <div>
                <h4 className="font-bold text-slate-800 dark:text-slate-100 text-xs sm:text-sm">الصورة الشخصية الحالية</h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  تظهر في المنشورات، تعليقات المجتمع، بطاقات المتجر، والمحادثات المباشرة.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <input
                type="file"
                ref={directFileInputRef}
                onChange={handleDirectFileChange}
                accept={ACCEPTED_IMAGE_TYPES}
                disabled={isCompressingAvatar}
                className="hidden"
              />
              <button
                type="button"
                disabled={isCompressingAvatar}
                onClick={() => directFileInputRef.current?.click()}
                className="flex-1 sm:flex-initial px-3.5 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-bold rounded-xl transition flex items-center justify-center gap-1.5 text-xs shadow-xs cursor-pointer active:scale-95"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{isCompressingAvatar ? 'جاري ضغط الصورة...' : 'رفع صورة من جهازك'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setTempAvatar(avatar);
                  setIsAvatarModalOpen(true);
                }}
                className="flex-1 sm:flex-initial px-3.5 py-2.5 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 font-bold rounded-xl transition flex items-center justify-center gap-1.5 text-xs cursor-pointer active:scale-95"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                <span>أفاتار أو رابط</span>
              </button>
            </div>
          </div>

          {avatarUploadError && !isAvatarModalOpen && (
            <div className="mb-4 flex items-center gap-2 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-3 py-2 text-xs font-bold text-rose-700 dark:text-rose-300">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{avatarUploadError}</span>
            </div>
          )}

          <form onSubmit={handleSaveInfo} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">الاسم الكامل الظاهر:</label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 text-xs font-semibold"
                  required
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block font-bold text-slate-700 dark:text-slate-300">اسم المستخدم (@username):</label>
                  <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-medium">متصل وبدون مسافات</span>
                </div>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.replace(/\s+/g, ''))}
                  onKeyDown={(e) => {
                    if (e.key === ' ' || e.code === 'Space') {
                      e.preventDefault();
                    }
                  }}
                  className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 text-xs font-bold font-mono"
                  required
                />
                <p className="text-[10px] text-slate-400 mt-1">يجب أن يكون المعرف كلمة واحدة متصلة دون أي مسافات.</p>
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">البريد الإلكتروني المعتمد:</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 text-xs"
                required
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">النبذة التعريفية (Bio):</label>
              <textarea
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                rows={3}
                className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 text-xs leading-relaxed"
              />
            </div>

            {infoError && (
              <div className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-xl text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{infoError}</span>
              </div>
            )}

            {infoSuccess && (
              <div className="p-3 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 rounded-xl text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                <Check className="w-4 h-4 shrink-0" />
                <span>تم حفظ وتحديث بيانات الملف الشخصي بنجاح!</span>
              </div>
            )}

            <button
              type="submit"
              className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-6 py-2.5 rounded-xl shadow-md transition flex items-center gap-1.5"
            >
              <Save className="w-4 h-4" />
              <span>حفظ التغييرات</span>
            </button>
          </form>
        </div>
      )}

      {/* TAB 2: Security & Password */}
      {activeTab === 'security' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-4">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">تغيير كلمة المرور وإعدادات الأمان</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              اختر كلمة مرور قوية تحتوي على حروف وأرقام ورموز للحماية القصوى
            </p>
          </div>

          <div className="flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 max-w-lg border border-slate-200/80 dark:border-slate-700/80">
            <button
              type="button"
              onClick={() => {
                setPwChangeMode('old_password');
                setSecurityError(null);
              }}
              className={`flex-1 py-2 text-xs font-bold rounded-lg transition ${
                pwChangeMode === 'old_password'
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              عبر كلمة المرور القديمة
            </button>
            <button
              type="button"
              onClick={() => {
                setPwChangeMode('email_otp');
                setSecurityError(null);
              }}
              className={`flex-1 py-2 text-xs font-bold rounded-lg transition ${
                pwChangeMode === 'email_otp'
                  ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              عبر الإيميل
            </button>
          </div>

          <form
            onSubmit={pwChangeMode === 'old_password' ? handleSaveSecurity : handleConfirmPwChangeEmailOtp}
            className="space-y-4 text-xs max-w-lg"
          >
            {pwChangeMode === 'old_password' ? (
              Boolean(currentUser.hasPassword ?? currentUser.password) ? (
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">كلمة المرور الحالية:</label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={oldPassword}
                    onChange={(e) => setOldPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
                    required
                  />
                </div>
              ) : (
                <div className="p-3 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900 rounded-xl text-indigo-800 dark:text-indigo-300 text-xs">
                  ℹ️ تم تسجيل حسابك عبر <strong>Google</strong>؛ يمكنك تعيين كلمة مرور جديدة ومباشرة لحسابك دون الحاجة لكلمة مرور سابقة.
                </div>
              )
            ) : (
              <div className="space-y-3 p-3.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-600 dark:text-slate-300">
                    سيُرسل رمز التحقق إلى: <span className="font-mono font-bold">{currentUser.email}</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleSendPwChangeEmailOtp}
                    disabled={isSendingPwResetOtp}
                    className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold shrink-0 disabled:opacity-50"
                  >
                    {isSendingPwResetOtp ? 'جاري الإرسال...' : pwResetStep === 'confirm' ? 'إعادة الإرسال' : 'إرسال الرمز'}
                  </button>
                </div>
                {pwResetNotice && (
                  <p className="text-[11px] text-indigo-700 dark:text-indigo-300">{pwResetNotice}</p>
                )}
                {pwResetDevCode && (
                  <div className="p-2 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-xl text-amber-800 dark:text-amber-200 text-[11px] flex items-center justify-between">
                    <span>رمز التحقق التجريبي:</span>
                    <span className="font-mono font-black tracking-widest select-all">{pwResetDevCode}</span>
                  </div>
                )}
                {pwResetStep === 'confirm' && (
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">رمز التحقق (6 أرقام):</label>
                    <input
                      type="text"
                      dir="ltr"
                      inputMode="numeric"
                      maxLength={24}
                      value={pwResetOtp}
                      onChange={(e) => setPwResetOtp(e.target.value)}
                      placeholder="000000"
                      className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl text-center font-mono font-bold tracking-[0.3em] outline-none focus:ring-2 focus:ring-indigo-500"
                      required
                    />
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">كلمة المرور الجديدة:</label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="8 أحرف على الأقل مع أرقام ورمز"
                  className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {/* Password strength meter */}
              {newPassword && (
                <div className="mt-2 space-y-1">
                  <div className="w-full bg-slate-100 dark:bg-slate-800 h-1.5 rounded-full overflow-hidden">
                    <div 
                      className={`h-full transition-all duration-300 ${
                        pwdStrength <= 25 ? 'bg-rose-500 w-1/4' :
                        pwdStrength <= 50 ? 'bg-amber-500 w-2/4' :
                        pwdStrength <= 75 ? 'bg-blue-500 w-3/4' : 'bg-emerald-500 w-full'
                      }`}
                    />
                  </div>
                  <span className="text-[10px] text-slate-400">
                    قوة كلمة المرور: {pwdStrength >= 75 ? 'قوية جداً 🛡️' : pwdStrength >= 50 ? 'متوسطة' : 'ضعيفة'}
                  </span>
                </div>
              )}
            </div>

            <div>
              <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">تأكيد كلمة المرور الجديدة:</label>
              <input
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="أعد كتابة كلمة المرور الجديدة"
                className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500"
                required
              />
            </div>

            {pwRequires2FA && (
              <div>
                <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                  رمز التحقق الثنائي (2FA) أو رمز الاسترداد:
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={pwTotpCode}
                  onChange={(e) => setPwTotpCode(e.target.value)}
                  placeholder="123456"
                  className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800 border border-indigo-300 dark:border-indigo-700 rounded-xl text-center font-mono outline-none focus:ring-2 focus:ring-indigo-500"
                  required
                />
              </div>
            )}

            {securityError && (
              <div className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-xl text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{securityError}</span>
              </div>
            )}

            {securitySuccess && (
              <div className="p-3 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 rounded-xl text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                <Check className="w-4 h-4 shrink-0" />
                <span>تم حفظ كلمة المرور بنجاح!</span>
              </div>
            )}

            <button
              type="submit"
              disabled={pwChangeMode === 'email_otp' && pwResetStep !== 'confirm'}
              className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold px-6 py-2.5 rounded-xl shadow-md transition flex items-center gap-1.5"
            >
              <KeyRound className="w-4 h-4" />
              <span>{Boolean(currentUser.hasPassword ?? currentUser.password) ? 'تحديث كلمة المرور' : 'تعيين كلمة المرور'}</span>
            </button>
          </form>

          {/* 2FA (TOTP + Backup Codes) Card */}
          <div className="pt-6 border-t border-slate-100 dark:border-slate-800 space-y-3 max-w-lg text-xs">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Shield className="w-4 h-4 text-indigo-500" />
                <span>المصادقة الثنائية (2FA / TOTP)</span>
              </h4>
              <span className={`px-2.5 py-1 rounded-lg text-[10px] font-bold ${
                currentUser.twoFactorEnabled
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
              }`}>
                {currentUser.twoFactorEnabled ? 'مفعّلة' : 'غير مفعّلة'}
              </span>
            </div>

            {!currentUser.twoFactorEnabled ? (
              <div className="space-y-2.5">
                <input
                  type="password"
                  value={twoFactorPasswordInput}
                  onChange={(e) => setTwoFactorPasswordInput(e.target.value)}
                  placeholder="كلمة المرور الحالية لتهيئة 2FA"
                  className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none"
                />
                {!twoFactorSetupData ? (
                  <button
                    type="button"
                    onClick={handle2FASetup}
                    disabled={is2FALoading}
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold disabled:opacity-50"
                  >
                    إعداد المصادقة الثنائية
                  </button>
                ) : (
                  <div className="space-y-2 p-3 bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded-xl">
                    <p className="text-[11px] text-indigo-800 dark:text-indigo-200">
                      المفتاح السري (أضفه في تطبيق المصادقة):
                    </p>
                    <div dir="ltr" className="font-mono font-bold text-xs bg-white dark:bg-slate-900 p-2 rounded-lg select-all break-all">
                      {twoFactorSetupData.secret}
                    </div>
                    <input
                      type="text"
                      dir="ltr"
                      value={twoFactorCodeInput}
                      onChange={(e) => setTwoFactorCodeInput(e.target.value)}
                      placeholder="أدخل رمز 6 أرقام من التطبيق"
                      className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl font-mono text-center"
                    />
                    <button
                      type="button"
                      onClick={handle2FAEnable}
                      disabled={is2FALoading}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold disabled:opacity-50"
                    >
                      تفعيل 2FA
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="password"
                    value={twoFactorPasswordInput}
                    onChange={(e) => setTwoFactorPasswordInput(e.target.value)}
                    placeholder="كلمة المرور الحالية"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none"
                  />
                  <input
                    type="text"
                    dir="ltr"
                    value={twoFactorCodeInput}
                    onChange={(e) => setTwoFactorCodeInput(e.target.value)}
                    placeholder="رمز 2FA أو استرداد"
                    className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl font-mono text-center outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={handle2FADisable}
                  disabled={is2FALoading}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-bold disabled:opacity-50"
                >
                  تعطيل المصادقة الثنائية
                </button>
              </div>
            )}

            {twoFactorBackupCodes && (
              <div className="p-3 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-xl space-y-2">
                <p className="text-[11px] font-bold text-amber-800 dark:text-amber-200">
                  رموز الاسترداد الاحتياطية (تظهر مرة واحدة فقط — احفظها الآن):
                </p>
                <div dir="ltr" className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
                  {twoFactorBackupCodes.map((c) => (
                    <span key={c} className="bg-white dark:bg-slate-900 px-2 py-1 rounded text-center select-all border border-amber-200/70 dark:border-amber-800/70">
                      {c}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {twoFactorErr && <p className="text-[11px] text-rose-600 dark:text-rose-400">{twoFactorErr}</p>}
            {twoFactorMsg && <p className="text-[11px] text-emerald-600 dark:text-emerald-400">{twoFactorMsg}</p>}
          </div>

          {/* Security Lock (PIN / Pattern) Card */}
          <form onSubmit={handleSaveSecurityLock} className="pt-6 border-t border-slate-100 dark:border-slate-800 space-y-3 max-w-lg text-xs">
            <h4 className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <Lock className="w-4 h-4 text-indigo-500" />
              <span>قفل الأمان السريع (PIN / النمط)</span>
            </h4>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="password"
                dir="ltr"
                inputMode="numeric"
                value={lockPin}
                onChange={(e) => setLockPin(e.target.value)}
                placeholder="رمز PIN (4-8 أرقام)"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none"
              />
              <input
                type="password"
                dir="ltr"
                value={lockPattern}
                onChange={(e) => setLockPattern(e.target.value)}
                placeholder="النمط مثل 0-1-2-5"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none"
              />
            </div>
            <input
              type="password"
              value={lockPassword}
              onChange={(e) => setLockPassword(e.target.value)}
              placeholder="كلمة المرور الحالية للتأكيد"
              className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none"
              required
            />
            <button
              type="submit"
              disabled={isLockSaving}
              className="px-4 py-2 bg-slate-800 dark:bg-slate-700 hover:bg-slate-900 text-white rounded-xl font-bold disabled:opacity-50"
            >
              {isLockSaving ? 'جاري الحفظ...' : 'حفظ قفل الأمان'}
            </button>
            {lockErr && <p className="text-[11px] text-rose-600 dark:text-rose-400">{lockErr}</p>}
            {lockMsg && <p className="text-[11px] text-emerald-600 dark:text-emerald-400">{lockMsg}</p>}
          </form>

          {/* Active Sessions Card */}
          <div className="pt-6 border-t border-slate-100 dark:border-slate-800 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Smartphone className="w-4 h-4 text-indigo-500" />
                <span>الجلسات النشطة ({activeSessions.length})</span>
              </h4>
              <button
                type="button"
                onClick={handleLogoutAllDevices}
                className="px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/50 text-rose-600 dark:text-rose-400 border border-slate-200 dark:border-slate-700 rounded-xl font-bold text-[11px] flex items-center gap-1"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>تسجيل الخروج من جميع الأجهزة</span>
              </button>
            </div>
            {isSessionsLoading ? (
              <div aria-busy="true" className="space-y-2 max-w-lg">
                <SessionCardSkeleton />
                <SessionCardSkeleton />
                <SessionCardSkeleton />
              </div>
            ) : activeSessions.length > 0 ? (
              <div className="space-y-2 max-w-lg">
                {activeSessions.map((s) => (
                  <div key={s.id} className="p-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl flex items-center justify-between gap-2">
                    <div className="truncate">
                      <p className="font-bold text-[11px] text-slate-800 dark:text-slate-200 truncate">
                        {s.userAgent || 'متصفح غير معروف'}
                      </p>
                      <p className="text-[10px] text-slate-400 font-mono">
                        {s.deviceId}
                      </p>
                    </div>
                    {s.isCurrent && (
                      <span className="px-2 py-0.5 bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 rounded text-[10px] font-bold shrink-0">
                        الجلسة الحالية
                      </span>
                    )}
                  </div>
                ))}
              </div>
            ) : null}
            {sessionsMsg && <p className="text-[11px] text-indigo-600 dark:text-indigo-400">{sessionsMsg}</p>}
          </div>

          {/* Section 2: Email Verification Suite */}
          <div className="pt-6 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <Mail className="w-4 h-4 text-indigo-500" />
                  <span>التحقق من البريد الإلكتروني (Email Verification)</span>
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  البريد المسجل: <span className="font-mono text-slate-700 dark:text-slate-300 font-semibold">{currentUser.email}</span>
                </p>
              </div>

              {isEmailVerifiedState ? (
                <span className="inline-flex items-center gap-1 px-3 py-1 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 rounded-xl text-xs font-bold shadow-xs">
                  <BadgeCheck className="w-4 h-4 text-emerald-500" />
                  <span>موثق ومفعل</span>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={handleSendEmailOtp}
                  disabled={isSendingOtp}
                  className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold transition flex items-center gap-1 shadow-xs disabled:opacity-50"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>{isSendingOtp ? 'جاري الإرسال...' : 'إرسال كود التفعيل (OTP)'}</span>
                </button>
              )}
            </div>

            {!isEmailVerifiedState && (
              <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-2xl text-[11px] text-amber-800 dark:text-amber-300 flex items-center justify-between">
                <span>⚠️ لم يتم تأكيد بريدك الإلكتروني بعد. تفعيل البريد يحمي حسابك ويمكنك من استرجاع كلمة المرور ومتابعة فواتير الشراء.</span>
                <button
                  type="button"
                  onClick={handleSendEmailOtp}
                  className="underline font-bold hover:text-amber-900 dark:hover:text-amber-100 shrink-0 mr-2"
                >
                  تأكيد الآن
                </button>
              </div>
            )}
          </div>

          {/* Section 3: Danger Zone — Permanent Account Deletion */}
          <div className="pt-6 border-t border-slate-100 dark:border-slate-800">
            <div className="p-5 bg-rose-50/70 dark:bg-rose-950/25 border border-rose-200 dark:border-rose-900/60 rounded-2xl space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h4 className="text-sm font-bold text-rose-800 dark:text-rose-300 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                    <span>منطقة الخطر — حذف الحساب نهائياً</span>
                  </h4>
                  <p className="text-xs text-rose-700/80 dark:text-rose-300/80 leading-relaxed max-w-xl">
                    يمكنك حذف حسابك نهائياً في أي وقت دون أي قيود أو شروط مسبقة. لحماية حسابك، يتم التحقق عبر كلمة المرور ورمز التحقق (OTP) المرسل إلى بريدك الإلكتروني، كما يمكنك تنزيل نسخة احتياطية آمنة من بياناتك قبل التأكيد.
                  </p>
                </div>

                <button
                  type="button"
                  data-testid="open-delete-account-btn"
                  onClick={handleOpenDeleteAccountModal}
                  className="px-4 py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-sm transition flex items-center justify-center gap-2 shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>حذف الحساب نهائياً</span>
                </button>
              </div>
            </div>
          </div>

          {/* Delete Account Confirmation Modal (Password + Email OTP + Safe Backup) */}
          {isDeleteAccountModalOpen && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/65 backdrop-blur-xs animate-fadeIn overflow-y-auto"
              onClick={handleCloseDeleteAccountModal}
              role="dialog"
              aria-modal="true"
              aria-labelledby="delete-account-modal-title"
            >
              <div
                className="bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900/70 rounded-3xl max-w-md w-full p-6 text-slate-900 dark:text-slate-100 space-y-5 shadow-2xl my-auto mx-auto relative"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Hidden Anti-Bot Honeypot Field */}
                <input
                  type="text"
                  name="fax_number"
                  value={deleteHoneypot}
                  onChange={(e) => setDeleteHoneypot(e.target.value)}
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  className="sr-only opacity-0 pointer-events-none h-0 w-0 absolute"
                />

                {/* Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-rose-100 dark:bg-rose-950/80 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                      <Trash2 className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 id="delete-account-modal-title" className="font-bold text-sm text-slate-900 dark:text-white">
                        تأكيد حذف الحساب نهائياً
                      </h3>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {deleteStep === 'verify'
                          ? 'الخطوة 1 من 2: تأكيد الهوية'
                          : 'الخطوة 2 من 2: التحقق عبر البريد (OTP)'}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleCloseDeleteAccountModal}
                    disabled={isDeletingAccount || isRequestingDeleteOtp}
                    className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-40 disabled:cursor-not-allowed"
                    aria-label="إغلاق"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Safe Pre-Delete Backup Banner */}
                <div className="flex items-center justify-between gap-3 p-3 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-2xl">
                  <div className="space-y-0.5">
                    <p className="text-xs font-bold text-slate-800 dark:text-slate-200">نسخة احتياطية آمنة</p>
                    <p className="text-[10px] text-slate-500 dark:text-slate-400">
                      تنزيل ملف JSON ببياناتك دون كلمة المرور أو البطاقة
                    </p>
                  </div>
                  <button
                    type="button"
                    data-testid="delete-account-backup-btn"
                    onClick={handleExportSafeBackup}
                    disabled={isDeletingAccount}
                    className="px-3 py-1.5 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-[11px] font-bold transition flex items-center gap-1.5 shrink-0 disabled:opacity-50"
                  >
                    {backupDownloaded ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                        <span>تم التنزيل</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-3.5 h-3.5" />
                        <span>تصدير JSON</span>
                      </>
                    )}
                  </button>
                </div>

                {deletePreflightLoading ? (
                  <div aria-busy="true" className="py-4 space-y-3">
                    <Skeleton className="h-14 w-full rounded-xl" />
                    <Skeleton className="h-10 w-full rounded-xl" />
                    <Skeleton className="h-10 w-2/3 rounded-xl" />
                  </div>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const hasEmail = deletePreflight ? deletePreflight.hasEmail : Boolean(currentUser.email);
                      if (deleteStep === 'verify' && hasEmail) {
                        handleRequestDeleteOtp();
                      } else {
                        handleConfirmDeleteAccount(e);
                      }
                    }}
                    className="space-y-4 text-xs"
                  >
                    {/* Warning text */}
                    <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200/80 dark:border-rose-900/60 rounded-xl text-rose-800 dark:text-rose-300 text-[11px] leading-relaxed">
                      تحذير: سيؤدي تأكيد الحذف أولاً إلى تسجيل الخروج الإجباري من جميع الأجهزة والتبويبات المفتوحة وإبطال الجلسات فوراً، ثم إزالة حسابك نهائياً مع إتاحة اسم المستخدم والبريد الإلكتروني لإعادة التسجيل لاحقاً.
                    </div>

                    {/* Password Verification Field */}
                    {(deletePreflight ? deletePreflight.hasPassword : Boolean(currentUser.hasPassword ?? currentUser.password)) ? (
                      <div className="space-y-1.5">
                        <label className="block font-bold text-slate-700 dark:text-slate-300">
                          كلمة المرور الحالية:
                        </label>
                        <div className="relative">
                          <input
                            type={showDeletePassword ? 'text' : 'password'}
                            data-testid="delete-account-password-input"
                            value={deletePassword}
                            onChange={(e) => setDeletePassword(e.target.value)}
                            disabled={isDeletingAccount || isRequestingDeleteOtp}
                            placeholder="أدخل كلمة المرور الحالية لتأكيد هويتك"
                            className="w-full px-3 py-2.5 pl-10 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-rose-500 disabled:opacity-60"
                            autoComplete="current-password"
                            required
                          />
                          <button
                            type="button"
                            onClick={() => setShowDeletePassword(prev => !prev)}
                            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                            aria-label="إظهار أو إخفاء كلمة المرور"
                          >
                            {showDeletePassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="p-3 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900/60 rounded-xl text-indigo-800 dark:text-indigo-300 text-[11px]">
                        تم تسجيل حسابك دون كلمة مرور محلية؛ سيتم تأكيد الحذف عبر رمز التحقق (OTP) المرسل إلى بريدك الإلكتروني فقط.
                      </div>
                    )}

                    {/* Step 2: Email OTP Input */}
                    {deleteStep === 'otp' && (
                      <div className="space-y-3 pt-1">
                        {deleteNotice && (
                          <div className="p-2.5 bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 rounded-xl text-indigo-700 dark:text-indigo-300 text-[11px] leading-relaxed">
                            {deleteNotice}
                          </div>
                        )}

                        {deleteDevPreviewCode && (
                          <div
                            data-testid="delete-account-dev-otp"
                            className="p-2.5 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-xl text-amber-800 dark:text-amber-200 text-[11px] flex items-center justify-between gap-2"
                          >
                            <span>رمز التحقق التجريبي (معاينة محلية):</span>
                            <span className="font-mono font-black text-sm tracking-widest select-all">
                              {deleteDevPreviewCode}
                            </span>
                          </div>
                        )}

                        <div className="space-y-1.5">
                          <label className="block font-bold text-slate-700 dark:text-slate-300">
                            رمز التحقق (6 أرقام) المرسل إلى{' '}
                            <span dir="ltr" className="font-mono text-rose-600 dark:text-rose-400">
                              {deletePreflight?.maskedEmail || currentUser.email}
                            </span>
                          </label>
                          <input
                            type="text"
                            dir="ltr"
                            inputMode="numeric"
                            maxLength={24}
                            data-testid="delete-account-otp-input"
                            value={deleteOtpInput}
                            onChange={(e) => setDeleteOtpInput(e.target.value)}
                            disabled={isDeletingAccount}
                            placeholder="000000"
                            className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-center text-lg font-mono font-bold tracking-[0.3em] outline-none focus:ring-2 focus:ring-rose-500 disabled:opacity-60"
                            autoComplete="one-time-code"
                            required
                          />
                        </div>

                        <div className="flex items-center justify-between">
                          <button
                            type="button"
                            disabled={isRequestingDeleteOtp || isDeletingAccount || deleteOtpCooldown > 0}
                            onClick={handleRequestDeleteOtp}
                            className="text-[11px] text-rose-600 dark:text-rose-400 hover:underline font-bold flex items-center gap-1.5 disabled:opacity-50 disabled:no-underline disabled:cursor-not-allowed"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${isRequestingDeleteOtp ? 'animate-spin' : ''}`} />
                            <span>
                              {deleteOtpCooldown > 0
                                ? `إعادة الإرسال بعد ${deleteOtpCooldown} ثانية`
                                : 'إعادة إرسال رمز التحقق'}
                            </span>
                          </button>
                          <span className="text-[10px] text-slate-400">صالح لمدة 15 دقيقة</span>
                        </div>
                      </div>
                    )}

                    {/* Optional 2FA / Backup Code input when enabled */}
                    {deleteStep === 'otp' && deleteRequires2FA && (
                      <div className="space-y-1.5">
                        <label className="block font-bold text-slate-700 dark:text-slate-300">
                          رمز التحقق الثنائي (2FA) أو رمز الاسترداد:
                        </label>
                        <input
                          type="text"
                          dir="ltr"
                          data-testid="delete-account-totp-input"
                          value={deleteTotpCode}
                          onChange={(e) => setDeleteTotpCode(e.target.value)}
                          disabled={isDeletingAccount}
                          placeholder="123456 أو ABCD-EF12"
                          className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800 border border-rose-300 dark:border-rose-700 rounded-xl text-center font-mono text-xs outline-none focus:ring-2 focus:ring-rose-500 disabled:opacity-60"
                          required
                        />
                      </div>
                    )}

                    {/* Error banner */}
                    {deleteError && (
                      <div
                        data-testid="delete-account-error"
                        className="p-3 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-900 rounded-xl text-rose-700 dark:text-rose-300 text-[11px] flex items-center gap-2"
                      >
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>{deleteError}</span>
                      </div>
                    )}

                    {/* Action buttons */}
                    <div className="flex gap-2.5 pt-2">
                      {deleteStep === 'verify' && (deletePreflight ? deletePreflight.hasEmail : Boolean(currentUser.email)) ? (
                        <button
                          type="submit"
                          data-testid="request-delete-otp-btn"
                          disabled={isRequestingDeleteOtp || isDeletingAccount}
                          className="flex-1 bg-rose-600 hover:bg-rose-700 text-white font-bold py-2.5 rounded-xl text-xs transition shadow-sm flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                        >
                          {isRequestingDeleteOtp ? (
                            <>
                              <RefreshCw className="w-4 h-4 animate-spin" />
                              <span>جاري إرسال الرمز...</span>
                            </>
                          ) : (
                            <>
                              <Mail className="w-4 h-4" />
                              <span>إرسال رمز التحقق عبر البريد</span>
                            </>
                          )}
                        </button>
                      ) : (
                        <button
                          type="submit"
                          data-testid="confirm-delete-account-btn"
                          disabled={isDeletingAccount || isRequestingDeleteOtp}
                          className="flex-1 bg-rose-600 hover:bg-rose-700 text-white font-bold py-2.5 rounded-xl text-xs transition shadow-sm flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                        >
                          {isDeletingAccount ? (
                            <>
                              <RefreshCw className="w-4 h-4 animate-spin" />
                              <span>جاري الحذف...</span>
                            </>
                          ) : (
                            <>
                              <Trash2 className="w-4 h-4" />
                              <span>حذف الحساب نهائياً</span>
                            </>
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={handleCloseDeleteAccountModal}
                        disabled={isDeletingAccount || isRequestingDeleteOtp}
                        className="px-4 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold py-2.5 rounded-xl text-xs transition disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        إلغاء
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          )}

          {/* Email OTP Verification Modal */}
          {showEmailVerifyModal && (
            <div 
              className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/60 backdrop-blur-xs animate-fadeIn overflow-y-auto"
              onClick={() => setShowEmailVerifyModal(false)}
            >
              <div 
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl max-w-sm w-full p-6 text-slate-900 dark:text-slate-100 space-y-4 shadow-2xl my-auto mx-auto"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 flex items-center justify-center font-bold">
                      <Mail className="w-4 h-4" />
                    </div>
                    <h3 className="font-bold text-sm">تأكيد البريد الإلكتروني</h3>
                  </div>
                  <button 
                    onClick={() => setShowEmailVerifyModal(false)}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <p className="text-xs text-slate-500 dark:text-slate-400">
                  تم إرسال رمز تحقق مؤلف من 6 أرقام إلى بريدك: <br/>
                  <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{currentUser.email}</span>
                </p>

                {otpServerMsg && (
                  <div className="p-2.5 bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 rounded-xl text-indigo-700 dark:text-indigo-300 text-[11px] leading-relaxed">
                    📧 {otpServerMsg}
                  </div>
                )}

                {emailVerifyDevOtp && (
                  <div
                    data-testid="email-verify-dev-otp"
                    className="p-2.5 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-xl text-amber-800 dark:text-amber-200 text-[11px] flex items-center justify-between gap-2"
                  >
                    <span>رمز التحقق التجريبي (معاينة محلية):</span>
                    <span className="font-mono font-black text-sm tracking-widest select-all">
                      {emailVerifyDevOtp}
                    </span>
                  </div>
                )}

                <div className="space-y-2">
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">أدخل رمز التحقق (OTP):</label>
                  <input
                    type="text"
                    maxLength={6}
                    value={emailOtp}
                    onChange={(e) => setEmailOtp(e.target.value.replace(/\D/g, ''))}
                    placeholder="أدخل الرمز (6 أرقام)"
                    className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-center text-lg font-mono font-bold tracking-widest outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <span className="text-[10px] text-slate-400 block text-center">
                    يرجى إدخال الرمز المكون من 6 أرقام المرسل إلى بريدك الإلكتروني
                  </span>
                </div>

                {emailOtpError && (
                  <div className="p-2.5 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-xl text-rose-700 dark:text-rose-300 text-xs flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>{emailOtpError}</span>
                  </div>
                )}

                {emailVerifySuccess && (
                  <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 rounded-xl text-emerald-700 dark:text-emerald-300 text-xs flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 shrink-0" />
                    <span>تم توثيق البريد الإلكتروني بنجاح! 🛡️</span>
                  </div>
                )}

                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    disabled={isSendingOtp || emailVerifyOtpCooldown > 0}
                    onClick={handleSendEmailOtp}
                    className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1.5 font-medium disabled:opacity-50 disabled:no-underline cursor-pointer disabled:cursor-not-allowed"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSendingOtp ? 'animate-spin' : ''}`} />
                    <span>
                      {emailVerifyOtpCooldown > 0
                        ? `إعادة الإرسال بعد (${emailVerifyOtpCooldown} ثانية)`
                        : 'إعادة إرسال الرمز'}
                    </span>
                  </button>
                </div>

                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    onClick={handleVerifyEmailOtp}
                    className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-2.5 rounded-xl text-xs transition shadow-sm"
                  >
                    تأكيد وتفعيل
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowEmailVerifyModal(false)}
                    className="px-4 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold py-2.5 rounded-xl text-xs transition"
                  >
                    إلغاء
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Payment Cards (Visa / Mastercard Management with Luhn Check & 3D Card Preview) */}
      {activeTab === 'payment' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-6">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">إدارة بطاقات الدفع (Visa / MasterCard)</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              يتم التحقق من صحة البطاقة بخوارزمية Luhn العالمية وتشفيرها مع دعم الشراء الآمن
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            
            {/* Left: Realistic Virtual 3D Glassmorphism Card */}
            <div className="lg:col-span-5">
              <div className="bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-800 text-white p-5 rounded-2xl shadow-xl border border-white/10 relative overflow-hidden aspect-[1.58/1] flex flex-col justify-between select-none">
                
                {/* Top of Card: Chip & Card Type */}
                <div className="flex items-center justify-between">
                  <div className="w-9 h-7 rounded-md bg-gradient-to-br from-amber-200 to-amber-400 border border-amber-500/50 flex items-center justify-center shadow-inner">
                    <div className="w-6 h-4 border border-amber-600/40 rounded-sm" />
                  </div>
                  <span className="font-extrabold text-sm tracking-wider text-indigo-300">
                    {rawCardNumber.startsWith('5') ? 'MasterCard' : 'VISA'}
                  </span>
                </div>

                {/* Card Number */}
                <div className="text-center my-2">
                  <span className="text-base sm:text-lg font-mono tracking-widest block font-bold text-slate-100">
                    {formatCardNumber(rawCardNumber) || '•••• •••• •••• ••••'}
                  </span>
                </div>

                {/* Bottom Card: Holder & Expiry */}
                <div className="flex items-end justify-between text-[10px] text-slate-300">
                  <div>
                    <span className="text-[8px] text-slate-400 uppercase block">حامل البطاقة</span>
                    <span className="font-bold tracking-wide uppercase font-mono text-white">
                      {cardHolder || 'NAME SURNAME'}
                    </span>
                  </div>

                  <div className="text-left">
                    <span className="text-[8px] text-slate-400 uppercase block">الصلاحية</span>
                    <span className="font-bold font-mono text-white">
                      {expiry || 'MM/YY'}
                    </span>
                  </div>
                </div>

                {/* Security badge on card */}
                <div className="absolute top-2 right-1/2 translate-x-1/2 opacity-20 pointer-events-none">
                  <ShieldCheck className="w-24 h-24 text-white" />
                </div>
              </div>

              <div className="mt-3 p-2 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/80 rounded-xl text-[11px] text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>محمية ومشفرة بـ SSL 256-Bit وفق معايير PCI-DSS</span>
              </div>
            </div>

            {/* Right: Card Details Form */}
            <div className="lg:col-span-7">
              {currentUser.savedCard && (
                <div className="mb-4 p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-2xl flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                    <div>
                      <p className="text-xs font-bold text-emerald-800 dark:text-emerald-300">
                        توجد بطاقة محفوظة: {currentUser.savedCard.cardNumber}
                      </p>
                      <p className="text-[10px] text-emerald-600 dark:text-emerald-400">
                        حامل البطاقة: {currentUser.savedCard.cardHolder}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleRemoveCard}
                    className="px-3 py-1.5 bg-rose-100 hover:bg-rose-200 dark:bg-rose-950 dark:hover:bg-rose-900 text-rose-700 dark:text-rose-300 rounded-xl text-xs font-bold transition"
                  >
                    حذف البطاقة
                  </button>
                </div>
              )}

              <form onSubmit={handleSaveCard} className="space-y-4 text-xs">
                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    رقم البطاقة (16 رقماً):
                  </label>
                  <input
                    type="text"
                    maxLength={19}
                    value={rawCardNumber}
                    onChange={(e) => {
                      const sanitized = e.target.value.replace(/\D/g, '');
                      setRawCardNumber(formatCardNumber(sanitized));
                      setCardError(null);
                    }}
                    placeholder="•••• •••• •••• ••••"
                    className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 font-mono font-bold"
                    required
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                    الاسم المكتوب على البطاقة:
                  </label>
                  <input
                    type="text"
                    value={cardHolder}
                    onChange={(e) => setCardHolder(e.target.value.toUpperCase())}
                    placeholder="الاسم كما هو مطبوع بالإنجليزية"
                    className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 font-mono font-bold uppercase"
                    required
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                      تاريخ الصلاحية (MM/YY):
                    </label>
                    <input
                      type="text"
                      maxLength={5}
                      value={expiry}
                      onChange={(e) => {
                        let val = e.target.value.replace(/\D/g, '');
                        if (val.length >= 3) {
                          val = `${val.slice(0, 2)}/${val.slice(2, 4)}`;
                        }
                        setExpiry(val);
                      }}
                      placeholder="MM/YY"
                      className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 font-mono font-bold text-center"
                      required
                    />
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 dark:text-slate-300 mb-1">
                      رمز الأمان (CVV):
                    </label>
                    <input
                      type="password"
                      maxLength={4}
                      value={cvv}
                      onChange={(e) => setCvv(e.target.value.replace(/\D/g, ''))}
                      placeholder="•••"
                      className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 font-mono font-bold text-center"
                      required
                    />
                  </div>
                </div>

                {cardError && (
                  <div className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-xl text-rose-700 dark:text-rose-300 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{cardError}</span>
                  </div>
                )}

                {cardSuccess && (
                  <div className="p-3 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 rounded-xl text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
                    <Check className="w-4 h-4 shrink-0" />
                    <span>تم التحقق من بطاقتك بنجاح وحفظها كوسيلة دفع آمنة!</span>
                  </div>
                )}

                {cardSecurityNotice && (
                  <div className="p-3 bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-900 rounded-xl text-indigo-700 dark:text-indigo-300 flex items-center gap-2 animate-fadeIn">
                    <ShieldCheck className="w-4 h-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
                    <span className="text-xs">{cardSecurityNotice}</span>
                  </div>
                )}

                <button
                  type="submit"
                  className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 rounded-xl shadow-md transition flex items-center justify-center gap-2"
                >
                  <CreditCard className="w-4 h-4" />
                  <span>{currentUser.savedCard ? 'تحديث بيانات البطاقة' : 'تأكيد وحفظ البطاقة'}</span>
                </button>
              </form>
            </div>

          </div>
        </div>
      )}

      {/* TAB 4: Seller Stats & Escrow Protection info */}
      {activeTab === 'stats' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-6">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">إحصائيات المبيعات والأرباح ومحفظة الضمان</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              متابعة دقيقة لعدد عمليات الشراء الفعلي، إجمالي الأرباح، ومتوسط تقييمات المشترين بالنجوم
            </p>
          </div>

          {(isProductsLoading && myProducts.length === 0) || (isPostsLoading && myPosts.length === 0 && myProducts.length === 0) ? (
            <div aria-busy="true">
              <ProfileStatsSkeleton />
            </div>
          ) : (
            <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-slate-50 dark:bg-slate-800 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 text-center space-y-1">
              <span className="text-xs text-slate-400 font-bold block">إجمالي عدد المبيعات المكتملة</span>
              <span className="text-2xl font-black text-slate-900 dark:text-white">{liveTotalSales} عملية بيع</span>
              <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold block">محدثة لحظياً لكل عملية</span>
            </div>

            <div className="bg-emerald-50 dark:bg-emerald-950/40 p-4 rounded-2xl border border-emerald-200 dark:border-emerald-800 text-center space-y-1">
              <span className="text-xs text-emerald-700 dark:text-emerald-400 font-bold block">إجمالي الأرباح المحققة</span>
              <span className="text-2xl font-black text-emerald-600 dark:text-emerald-400">
                ${totalRevenue.toLocaleString()}
              </span>
              <span className="text-[10px] text-emerald-700/80 dark:text-emerald-400/80 font-semibold block">سعر المنتجات × الكمية المباعة</span>
            </div>

            <div className="bg-amber-50 dark:bg-amber-950/40 p-4 rounded-2xl border border-amber-200 dark:border-amber-800 text-center space-y-1">
              <span className="text-xs text-amber-700 dark:text-amber-400 font-bold block">متوسط تقييم المشترين بالنجوم</span>
              {effectiveReviewsCount > 0 ? (
                <div className="space-y-0.5">
                  <span className="text-2xl font-black text-amber-600 dark:text-amber-400 flex items-center justify-center gap-1">
                    ⭐ {effectiveRating} / 5
                  </span>
                  <span className="text-[10px] text-amber-700/80 dark:text-amber-400/80 font-bold block">
                    بناءً على {effectiveReviewsCount} تقييم حقيقي
                  </span>
                </div>
              ) : (
                <span className="text-sm font-bold text-slate-400 py-1 block">
                  لا توجد تقييمات بعد (0 تقييم)
                </span>
              )}
            </div>
          </div>

          {/* Product-by-product breakdown if products exist */}
          {myProducts.length > 0 && (
            <div className="space-y-3 pt-2">
              <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300">تفاصيل مبيعات وأرباح منتجاتك المعروضة:</h4>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
                {myProducts.map(p => {
                  const pSales = p.salesCount || 0;
                  const pRev = (p.price || 0) * pSales;
                  return (
                    <div key={p.id} className="p-3 bg-slate-50/50 dark:bg-slate-800/30 flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-slate-200 dark:bg-slate-700 overflow-hidden shrink-0 flex items-center justify-center">
                          {p.media && p.media.length > 0 ? (
                            p.media[0].type === 'video' || isVideoUrl(p.media[0].url) ? (
                              <Play className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                            ) : (
                              <ImageWithSkeleton src={getSafeMediaUrl(p.media[0].url)} alt={p.title} className="w-full h-full" />
                            )
                          ) : (
                            <Package className="w-4 h-4 text-slate-400" />
                          )}
                        </div>
                        <div>
                          <span className="font-bold text-slate-900 dark:text-white block line-clamp-1">{p.title}</span>
                          <span className="text-[10px] text-slate-400">${p.price} للنسخة</span>
                        </div>
                      </div>
                      <div className="text-left flex items-center gap-4">
                        <div className="text-center">
                          <span className="text-[10px] text-slate-400 block">المبيعات</span>
                          <span className="font-bold text-slate-800 dark:text-slate-200">{pSales}</span>
                        </div>
                        <div className="text-center">
                          <span className="text-[10px] text-slate-400 block">الأرباح</span>
                          <span className="font-bold text-emerald-600 dark:text-emerald-400">${pRev.toLocaleString()}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
            </>
          )}

          <div className="p-4 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-900 rounded-2xl text-xs text-indigo-900 dark:text-indigo-200 space-y-2">
            <h4 className="font-bold flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              كيف يضمن نظام Escrow سلامتك وسمعتك كبائع؟
            </h4>
            <p className="leading-relaxed text-[11px]">
              عند قيام أي مشترٍ بشراء منتج رقمي، تظل الأموال محجوزة في محفظة المنصة الآمنة لمدة 14 يوماً. بعد انتهاء فترة الضمان أو تأكيد المشتري رضاه، يتم تحويل المبلغ مباشرة إلى رصيدك البنكي القابل للسحب، مما يبني سمعة لا تشوبها شائبة ويمنع الشكاوى الكيدية.
            </p>
          </div>
        </div>
      )}

      {/* AVATAR EDIT MODAL */}
      {isAvatarModalOpen && (
        <div 
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/60 backdrop-blur-sm animate-fadeIn overflow-y-auto"
          onClick={() => {
            setIsAvatarModalOpen(false);
            setAvatarUploadError(null);
          }}
        >
          <div 
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl w-full max-w-lg p-5 sm:p-6 shadow-2xl relative space-y-5 animate-scaleUp overflow-hidden max-h-[90vh] flex flex-col my-auto mx-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800 shrink-0">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                  <Camera className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">تعديل الصورة الشخصية</h3>
                  <p className="text-[11px] text-slate-500">اختر الطريقة الأنسب لك لتحديث صورتك الشخصية</p>
                </div>
              </div>
              <button
                onClick={() => {
                  setIsAvatarModalOpen(false);
                  setAvatarUploadError(null);
                }}
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Navigation Tabs inside modal */}
            <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/70 p-1 rounded-xl text-xs font-bold shrink-0">
              <button
                type="button"
                onClick={() => {
                  setAvatarModalTab('upload');
                  setAvatarUploadError(null);
                }}
                className={`flex-1 py-2 px-3 rounded-lg transition flex items-center justify-center gap-1.5 ${
                  avatarModalTab === 'upload'
                    ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>رفع من الجهاز</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setAvatarModalTab('preset');
                  setAvatarUploadError(null);
                }}
                className={`flex-1 py-2 px-3 rounded-lg transition flex items-center justify-center gap-1.5 ${
                  avatarModalTab === 'preset'
                    ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>أفاتار جاهز</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setAvatarModalTab('url');
                  setAvatarUploadError(null);
                }}
                className={`flex-1 py-2 px-3 rounded-lg transition flex items-center justify-center gap-1.5 ${
                  avatarModalTab === 'url'
                    ? 'bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>رابط خارجي</span>
              </button>
            </div>

            {/* Error Message if any */}
            {avatarUploadError && (
              <div className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-xl text-rose-700 dark:text-rose-300 flex items-center gap-2 text-xs shrink-0">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{avatarUploadError}</span>
              </div>
            )}

            {/* Tab Contents (Scrollable area) */}
            <div className="flex-1 overflow-y-auto space-y-4 pr-1">
              {/* TAB 1: Upload from Device */}
              {avatarModalTab === 'upload' && (
                <div className="space-y-3">
                  <input
                    type="file"
                    ref={modalFileInputRef}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) processImageFile(file);
                    }}
                    accept={ACCEPTED_IMAGE_TYPES}
                    disabled={isCompressingAvatar}
                    className="hidden"
                  />

                  <div
                    onClick={() => !isCompressingAvatar && modalFileInputRef.current?.click()}
                    className="border-2 border-dashed border-indigo-200 dark:border-indigo-900/60 hover:border-indigo-500 dark:hover:border-indigo-500 rounded-2xl p-6 text-center cursor-pointer bg-slate-50/70 dark:bg-slate-800/40 hover:bg-indigo-50/40 dark:hover:bg-indigo-950/20 transition flex flex-col items-center justify-center gap-2.5"
                  >
                    <div className="w-12 h-12 rounded-2xl bg-indigo-100 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                      <Upload className="w-6 h-6" />
                    </div>
                    <div>
                      <span className="font-bold text-xs text-slate-800 dark:text-slate-200 block">
                        {isCompressingAvatar ? 'جاري ضغط وتحسين الصورة...' : 'انقر لاختيار صورة من هاتفك أو حاسوبك'}
                      </span>
                      <span className="text-[11px] text-slate-400 mt-1 block">
                        صيغ مدعومة: JPG, PNG, WEBP, AVIF (حتى 6 ميغابايت) وGIF (حتى 700 كيلوبايت)
                      </span>
                    </div>
                    <button
                      type="button"
                      className="mt-1 px-4 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-bold shadow-xs hover:bg-indigo-700 transition"
                    >
                      تصفح الملفات
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 2: Curated Presets */}
              {avatarModalTab === 'preset' && (
                <div className="space-y-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    اختر صورة رمزية معبرة من الأفاتارات المصممة بعناية:
                  </p>
                  <div className="grid grid-cols-4 sm:grid-cols-6 gap-2.5">
                    {PRESET_AVATARS.map((preset) => {
                      const isSelected = tempAvatar === preset.url;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setTempAvatar(preset.url);
                            setAvatarUploadError(null);
                          }}
                          className={`relative rounded-2xl overflow-hidden aspect-square border-2 transition p-0.5 group cursor-pointer ${
                            isSelected 
                              ? 'border-indigo-600 dark:border-indigo-400 ring-2 ring-indigo-500/30' 
                              : 'border-slate-200 dark:border-slate-700 hover:border-slate-400'
                          }`}
                        >
                          <ImageWithSkeleton
                            src={getSafeMediaUrl(preset.url)}
                            alt={preset.label}
                            className="w-full h-full rounded-xl"
                            mediaClassName="object-cover rounded-xl group-hover:scale-105 transition"
                          />
                          {isSelected && (
                            <div className="absolute inset-0 bg-indigo-600/30 flex items-center justify-center">
                              <div className="w-5 h-5 rounded-full bg-indigo-600 text-white flex items-center justify-center shadow-md">
                                <Check className="w-3 h-3 stroke-[3]" />
                              </div>
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* TAB 3: Direct URL */}
              {avatarModalTab === 'url' && (
                <div className="space-y-3">
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                    أدخل رابط الصورة المباشر (URL):
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      placeholder="https://images.unsplash.com/..."
                      className="flex-1 px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl outline-none focus:ring-2 focus:ring-indigo-500 text-xs text-left font-mono"
                      dir="ltr"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (urlInput.trim()) {
                          setTempAvatar(urlInput.trim());
                          setAvatarUploadError(null);
                        } else {
                          setAvatarUploadError('يرجى كتابة رابط صورة صالح أولاً.');
                        }
                      }}
                      className="px-3.5 py-2 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 rounded-xl text-xs font-bold transition shrink-0"
                    >
                      معاينة
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-400">
                    تأكد أن الرابط ينتهي بصيغة صورة أو من مصادر صور عامة موثوقة.
                  </p>
                </div>
              )}

              {/* Live Preview Box */}
              <div className="p-3.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/80 rounded-2xl flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  {/* Square preview */}
                  <div className="text-center">
                    <ImageWithSkeleton
                      src={getSafeMediaUrl(tempAvatar)}
                      alt="معاينة"
                      className="w-14 h-14 rounded-2xl ring-2 ring-indigo-500/40 shadow-sm mx-auto bg-white dark:bg-slate-900"
                      onError={() => {
                        setAvatarUploadError('تعذر تحميل الصورة من هذا الرابط، تأكد من صحة الرابط.');
                      }}
                    />
                    <span className="text-[9px] text-slate-400 font-bold block mt-1">مربع</span>
                  </div>

                  {/* Circular preview */}
                  <div className="text-center">
                    <ImageWithSkeleton
                      src={getSafeMediaUrl(tempAvatar)}
                      alt="معاينة دائرية"
                      className="w-14 h-14 rounded-full ring-2 ring-indigo-500/40 shadow-sm mx-auto bg-white dark:bg-slate-900"
                      onError={() => {
                        setAvatarUploadError('تعذر تحميل الصورة من هذا الرابط، تأكد من صحة الرابط.');
                      }}
                    />
                    <span className="text-[9px] text-slate-400 font-bold block mt-1">دائري</span>
                  </div>

                  <div className="mr-2">
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-100 block">
                      معاينة الظهور
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5">
                      هكذا ستبدو صورتك في المجتمع والمتجر
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setTempAvatar(currentUser.avatar)}
                  className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition text-xs flex items-center gap-1 font-semibold"
                  title="استعادة الصورة الأصلية"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline text-[10px]">استعادة</span>
                </button>
              </div>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setIsAvatarModalOpen(false);
                  setAvatarUploadError(null);
                }}
                className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 font-bold text-xs hover:bg-slate-50 dark:hover:bg-slate-800 transition"
              >
                إلغاء
              </button>

              <button
                type="button"
                onClick={() => handleSaveAvatar()}
                className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-md transition flex items-center gap-1.5 active:scale-95 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>حفظ واعتماد الصورة الشخصية</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DELETE CONFIRMATION MODAL FOR POSTS & PRODUCTS */}
      {deleteConfirmTarget && (
        <div 
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
          onClick={() => setDeleteConfirmTarget(null)}
        >
          <div 
            className="bg-white dark:bg-slate-900 rounded-3xl max-w-sm w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl text-center animate-scaleUp my-auto mx-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-14 h-14 mx-auto mb-3 rounded-2xl bg-rose-50 dark:bg-rose-950/60 border border-rose-100 dark:border-rose-900 flex items-center justify-center text-rose-600 dark:text-rose-400">
              <Trash2 className="w-7 h-7" />
            </div>
            <h4 className="text-base font-bold text-slate-900 dark:text-white mb-2">
              تأكيد حذف {deleteConfirmTarget.type === 'post' ? 'المنشور' : 'المنتج'}؟
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-6 leading-relaxed">
              هل أنت متأكد من رغبتك في حذف <span className="font-bold text-slate-700 dark:text-slate-200">"{deleteConfirmTarget.title}"</span> نهائياً من الموقع؟ سيتم حذفه من المنصة وقاعدة البيانات.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  if (deleteConfirmTarget.type === 'post' && onDeletePost) {
                    onDeletePost(deleteConfirmTarget.id);
                  } else if (deleteConfirmTarget.type === 'product' && onDeleteProduct) {
                    onDeleteProduct(deleteConfirmTarget.id);
                  }
                  setDeleteConfirmTarget(null);
                }}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-xl text-xs shadow-md transition cursor-pointer"
              >
                نعم، احذف نهائياً
              </button>
              <button
                type="button"
                onClick={() => setDeleteConfirmTarget(null)}
                className="flex-1 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold rounded-xl text-xs transition cursor-pointer"
              >
                إلغاء
              </button>
            </div>
          </div>
        </div>
      )}

      {/* EMAIL CHANGE VERIFICATION MODAL */}
      {isEmailChangeModalOpen && (
        <div 
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
          onClick={() => setIsEmailChangeModalOpen(false)}
        >
          <div 
            className="bg-white dark:bg-slate-900 rounded-3xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl animate-scaleUp text-right my-auto mx-auto"
            onClick={(e) => e.stopPropagation()}
          >
            
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-100 dark:border-indigo-900 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
                  <Mail className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    تأكيد تغيير البريد الإلكتروني
                  </h4>
                  <p className="text-[11px] text-slate-500">تحقق أمني مضاعف لحماية حسابك</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsEmailChangeModalOpen(false)}
                className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl text-slate-400 hover:text-slate-600 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs space-y-2">
                <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                  <span>البريد الحالي (المسجل):</span>
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-200">{currentUser.email || 'غير مسجل مسبقاً'}</span>
                </div>
                <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                  <span>البريد الجديد المطلوب:</span>
                  <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{pendingNewEmail}</span>
                </div>
              </div>

              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {currentUser.email && isEmailVerifiedState ? (
                  <>
                    لحماية حسابك من الاختراق والاستيلاء غير المصرح به، تم إرسال رمز التحقق (OTP) المكوّن من 6 أرقام إلى بريدك الإلكتروني الحالي والمسجل لدينا <strong className="text-indigo-600 dark:text-indigo-400 font-mono">{currentUser.email}</strong> لتأكيد ملكيتك للحساب والموافقة على التحويل إلى البريد الجديد:
                  </>
                ) : (
                  <>
                    لتأكيد وتوثيق بريدك الإلكتروني الجديد، تم إرسال رمز التحقق (OTP) المكوّن من 6 أرقام إلى البريد <strong className="text-indigo-600 dark:text-indigo-400 font-mono">{pendingNewEmail}</strong>:
                  </>
                )}
              </p>

              {emailChangeRequiresPassword && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                    كلمة المرور الحالية (مطلوبة لتغيير البريد غير الموثق):
                  </label>
                  <input
                    type="password"
                    value={emailChangePassword}
                    onChange={(e) => {
                      setEmailChangePassword(e.target.value);
                      setEmailChangeOtpError(null);
                    }}
                    placeholder="أدخل كلمة المرور الحالية ثم اضغط إعادة الإرسال"
                    className="w-full px-4 py-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl outline-none focus:ring-2 focus:ring-indigo-500 text-xs text-slate-900 dark:text-white"
                  />
                </div>
              )}

              {emailChangeDevOtp && (
                <div
                  data-testid="email-change-dev-otp"
                  className="p-2.5 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-xl text-amber-800 dark:text-amber-200 text-[11px] flex items-center justify-between gap-2"
                >
                  <span>رمز التحقق التجريبي (معاينة محلية):</span>
                  <span className="font-mono font-black text-sm tracking-widest select-all">
                    {emailChangeDevOtp}
                  </span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  رمز التحقق (OTP):
                </label>
                <input
                  type="text"
                  maxLength={6}
                  value={emailChangeOtp}
                  onChange={(e) => {
                    setEmailChangeOtp(e.target.value.replace(/\D/g, ''));
                    setEmailChangeOtpError(null);
                  }}
                  placeholder="أدخل الرمز (6 أرقام)"
                  className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl outline-none focus:ring-2 focus:ring-indigo-500 text-center font-mono text-xl tracking-[0.3em] font-bold text-slate-900 dark:text-white"
                  autoFocus
                />
              </div>

              {emailChangeOtpError && (
                <div className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-xl text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{emailChangeOtpError}</span>
                </div>
              )}

              {emailChangeOtpNotice && (
                <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl text-emerald-800 dark:text-emerald-300 text-[11px] flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                  <span>{emailChangeOtpNotice}</span>
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  disabled={isSendingEmailChangeOtp || emailChangeOtpCooldown > 0}
                  onClick={handleResendEmailChangeOtp}
                  className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1.5 font-medium disabled:opacity-50 disabled:no-underline cursor-pointer disabled:cursor-not-allowed"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSendingEmailChangeOtp ? 'animate-spin' : ''}`} />
                  <span>
                    {emailChangeOtpCooldown > 0
                      ? `إعادة الإرسال بعد (${emailChangeOtpCooldown} ثانية)`
                      : 'إعادة إرسال الرمز'}
                  </span>
                </button>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleConfirmEmailChange}
                  className="flex-1 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-xs shadow-md transition cursor-pointer flex items-center justify-center gap-2"
                >
                  <Check className="w-4 h-4" />
                  <span>تأكيد تغيير البريد</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsEmailChangeModalOpen(false)}
                  className="px-4 py-3 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold rounded-xl text-xs transition cursor-pointer"
                >
                  إلغاء
                </button>
              </div>

            </div>
          </div>
        </div>
      )}

      {/* CARD ACTION (SAVE / REMOVE) OTP VERIFICATION MODAL */}
      {isCardOtpModalOpen && (
        <div 
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
          onClick={() => setIsCardOtpModalOpen(false)}
        >
          <div 
            className="bg-white dark:bg-slate-900 rounded-3xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 shadow-2xl animate-scaleUp text-right my-auto mx-auto"
            onClick={(e) => e.stopPropagation()}
          >
            
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className={`w-10 h-10 rounded-xl border flex items-center justify-center ${
                  cardOtpAction === 'save'
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-100 dark:border-emerald-900 text-emerald-600 dark:text-emerald-400'
                    : 'bg-rose-50 dark:bg-rose-950/60 border-rose-100 dark:border-rose-900 text-rose-600 dark:text-rose-400'
                }`}>
                  {cardOtpAction === 'save' ? <CreditCard className="w-5 h-5" /> : <Trash2 className="w-5 h-5" />}
                </div>
                <div>
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    {cardOtpAction === 'save' 
                      ? (currentUser.savedCard ? 'تأكيد تحديث بيانات البطاقة' : 'تأكيد حفظ البطاقة البنكية') 
                      : 'تأكيد حذف وسيلة الدفع'}
                  </h4>
                  <p className="text-[11px] text-slate-500">تحقق أمني مصرفي عبر البريد الإلكتروني</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsCardOtpModalOpen(false)}
                className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl text-slate-400 hover:text-slate-600 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200 dark:border-slate-700 text-xs space-y-2">
                <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                  <span>البريد المعتمد للتحقق:</span>
                  <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">{currentUser.email || email || 'غير مسجل'}</span>
                </div>
                <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                  <span>البطاقة البنكية:</span>
                  <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                    {cardOtpAction === 'save' 
                      ? `•••• ${pendingCardData?.last4 || '****'}` 
                      : `•••• ${currentUser.savedCard?.last4 || '****'}`}
                  </span>
                </div>
              </div>

              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {cardOtpAction === 'save'
                  ? `لحماية أموالك من أي إضافة أو تغيير غير مصرح به، أرسلنا رمز تحقق أمني (OTP) مكوّن من 6 أرقام إلى بريدك الإلكتروني (${currentUser.email || email}). يرجى إدخال الرمز لتأكيد العملية:`
                  : `لتأكيد رغبتك في حذف وإلغاء ارتباط وسيلة الدفع بحسابك، أرسلنا رمز تحقق أمني (OTP) مكوّن من 6 أرقام إلى بريدك الإلكتروني (${currentUser.email || email}). يرجى كتابة الرمز لتأكيد الإزالة:`}
              </p>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1.5">
                  رمز التحقق الأمني (OTP):
                </label>
                <input
                  type="text"
                  maxLength={6}
                  value={cardOtpInput}
                  onChange={(e) => {
                    setCardOtpInput(e.target.value.replace(/\D/g, ''));
                    setCardOtpError(null);
                  }}
                  placeholder="أدخل الرمز (6 أرقام)"
                  className="w-full px-4 py-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl outline-none focus:ring-2 focus:ring-emerald-500 text-center font-mono text-xl tracking-[0.3em] font-bold text-slate-900 dark:text-white"
                  autoFocus
                />
              </div>

              {cardOtpError && (
                <div className="p-3 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-xl text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{cardOtpError}</span>
                </div>
              )}

              {cardOtpNotice && (
                <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl text-emerald-800 dark:text-emerald-300 text-[11px] flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                  <span>{cardOtpNotice}</span>
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  disabled={isSendingCardOtp || cardOtpCooldown > 0}
                  onClick={handleResendCardOtp}
                  className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1.5 font-medium disabled:opacity-50 disabled:no-underline cursor-pointer disabled:cursor-not-allowed"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSendingCardOtp ? 'animate-spin' : ''}`} />
                  <span>
                    {cardOtpCooldown > 0
                      ? `إعادة الإرسال بعد (${cardOtpCooldown} ثانية)`
                      : 'إعادة إرسال الرمز'}
                  </span>
                </button>
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleConfirmCardOtp}
                  className={`flex-1 py-3 text-white font-bold rounded-xl text-xs shadow-md transition cursor-pointer flex items-center justify-center gap-2 ${
                    cardOtpAction === 'save'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  <Check className="w-4 h-4" />
                  <span>{cardOtpAction === 'save' ? 'تأكيد واعتماد البطاقة' : 'تأكيد حذف البطاقة'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsCardOtpModalOpen(false)}
                  className="px-4 py-3 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold rounded-xl text-xs transition cursor-pointer"
                >
                  إلغاء
                </button>
              </div>

            </div>
          </div>
        </div>
      )}

      {/* SUCCESS FLOATING TOAST */}
      {avatarToast && (
        <div className="fixed bottom-24 sm:bottom-8 right-6 z-50 bg-emerald-600 text-white px-4 py-3 rounded-2xl shadow-xl flex items-center gap-2.5 text-xs font-bold animate-slideUp">
          <div className="w-6 h-6 rounded-full bg-white/20 flex items-center justify-center">
            <Check className="w-3.5 h-3.5 stroke-[3]" />
          </div>
          <span>تم تحديث صورتك الشخصية بنجاح في كامل المنصة!</span>
        </div>
      )}

      {/* Media Lightbox Modal for Posts & Products in Profile */}
      <MediaLightboxModal
        isOpen={lightboxState.isOpen}
        onClose={() => setLightboxState(prev => ({ ...prev, isOpen: false }))}
        mediaList={lightboxState.mediaList}
        initialIndex={lightboxState.initialIndex}
        title={lightboxState.title}
        author={lightboxState.author}
      />

    </div>
  );
};
