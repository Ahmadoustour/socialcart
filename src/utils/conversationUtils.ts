import { Conversation, User } from '../types';

export const DELETED_ACCOUNT_LABEL = 'الحساب محذوف';

export function isConversationDeleted(conv?: Conversation | null): boolean {
  if (!conv) return false;
  return Boolean(
    conv.creatorDeleted ||
    conv.participantDeleted ||
    (Array.isArray(conv.deletedParticipantIds) && conv.deletedParticipantIds.length > 0)
  );
}

/**
 * Standardize any username: removes leading @ and spaces, converts to lowercase.
 */
export function normalizeUsername(u?: string | null): string {
  if (!u) return '';
  return u.toLowerCase().trim().replace(/^@+/, '');
}

/**
 * Accurately determines the OTHER participant (partner) in a conversation relative to the active user.
 * Prefers immutable userId matching and marks deleted partners clearly with «الحساب محذوف».
 */
export function getConversationPartner(conv: Conversation, currentUser?: User) {
  const cleanCurrent = normalizeUsername(currentUser?.username);
  const cleanCurrentId = (currentUser?.id || '').trim();
  const hasDeleted = isConversationDeleted(conv);

  const creatorU = normalizeUsername(conv.creatorUsername);
  const participantU = normalizeUsername(conv.participantUsername);

  const isCreatorMe = Boolean(
    (cleanCurrentId && conv.creatorId && conv.creatorId === cleanCurrentId && !conv.creatorDeleted) ||
    (!hasDeleted && !conv.creatorId && cleanCurrent && creatorU && creatorU === cleanCurrent)
  );

  const isParticipantMe = Boolean(
    (cleanCurrentId && conv.participantId && conv.participantId === cleanCurrentId && !conv.participantDeleted) ||
    (!hasDeleted && !conv.participantId && cleanCurrent && participantU && participantU === cleanCurrent)
  );

  const formatName = (name?: string, fallback?: string, isDeleted?: boolean) => {
    const base = (name || fallback || 'مستخدم').trim();
    if (!isDeleted) return base;
    return base.includes(DELETED_ACCOUNT_LABEL) ? base : `${base} (${DELETED_ACCOUNT_LABEL})`;
  };

  if (isCreatorMe && !isParticipantMe) {
    const isPartnerDeleted = Boolean(
      conv.participantDeleted ||
      (conv.participantId && conv.deletedParticipantIds?.includes(conv.participantId))
    );
    return {
      username: conv.participantUsername,
      displayName: formatName(conv.participantDisplayName, conv.participantUsername, isPartnerDeleted),
      avatar: conv.participantAvatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80',
      id: conv.participantId,
      isVerified: isPartnerDeleted ? false : conv.isVerified,
      isDeleted: isPartnerDeleted
    };
  }

  if (isParticipantMe && !isCreatorMe) {
    const isPartnerDeleted = Boolean(
      conv.creatorDeleted ||
      (conv.creatorId && conv.deletedParticipantIds?.includes(conv.creatorId))
    );
    return {
      username: conv.creatorUsername || conv.participantUsername,
      displayName: formatName(conv.creatorDisplayName, conv.creatorUsername || conv.participantDisplayName, isPartnerDeleted),
      avatar: conv.creatorAvatar || conv.participantAvatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80',
      id: conv.creatorId || conv.participantId,
      isVerified: isPartnerDeleted ? false : conv.isVerified,
      isDeleted: isPartnerDeleted
    };
  }

  if (conv.creatorDeleted && !conv.participantDeleted) {
    return {
      username: conv.creatorUsername || conv.participantUsername,
      displayName: formatName(conv.creatorDisplayName, conv.creatorUsername, true),
      avatar: conv.creatorAvatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80',
      id: conv.creatorId,
      isVerified: false,
      isDeleted: true
    };
  }

  if (conv.participantDeleted && !conv.creatorDeleted) {
    return {
      username: conv.participantUsername,
      displayName: formatName(conv.participantDisplayName, conv.participantUsername, true),
      avatar: conv.participantAvatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80',
      id: conv.participantId,
      isVerified: false,
      isDeleted: true
    };
  }

  if (cleanCurrent && !hasDeleted && creatorU && creatorU !== cleanCurrent) {
    return {
      username: conv.creatorUsername!,
      displayName: conv.creatorDisplayName || conv.creatorUsername!,
      avatar: conv.creatorAvatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80',
      id: conv.creatorId,
      isVerified: conv.isVerified,
      isDeleted: false
    };
  }

  const fallbackDeleted = Boolean(conv.participantDeleted);
  return {
    username: conv.participantUsername,
    displayName: formatName(conv.participantDisplayName, conv.participantUsername, fallbackDeleted),
    avatar: conv.participantAvatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80',
    id: conv.participantId,
    isVerified: fallbackDeleted ? false : conv.isVerified,
    isDeleted: fallbackDeleted
  };
}

/**
 * Accurately calculate how many UNREAD messages the current user has in this conversation.
 * Uses immutable userId keys (`unreadCountById`, `lastReadAtById`, `readByIds`, `senderId`) first.
 */
export function getConversationUnreadCount(
  conv: Conversation,
  currentUsername?: string | null,
  activeConversationId?: string | null,
  currentUserId?: string | null
): number {
  if (!conv) return 0;
  const myU = normalizeUsername(currentUsername);
  const myId = (currentUserId || '').trim();
  if ((!myId || myId === 'guest') && (!myU || myU === 'guest')) return 0;

  if (activeConversationId && conv.id === activeConversationId) {
    return 0;
  }

  const hasDeleted = isConversationDeleted(conv);

  if (myId && conv.unreadCountById && typeof conv.unreadCountById[myId] === 'number') {
    return Math.max(0, conv.unreadCountById[myId]);
  }

  if (!hasDeleted && myU && conv.unreadCountBy && typeof conv.unreadCountBy[myU] === 'number') {
    if (conv.unreadCountBy[myU] === 0) {
      return 0;
    }
  }

  if (Array.isArray(conv.messages) && conv.messages.length > 0) {
    let unreadCount = 0;
    const lastReadIso = (myId && conv.lastReadAtById?.[myId]) || (!hasDeleted && myU ? conv.lastReadAtBy?.[myU] : undefined);
    const lastReadTime = lastReadIso ? new Date(lastReadIso).getTime() : 0;

    for (const msg of conv.messages) {
      if (!msg) continue;
      const isFromMe = myId && msg.senderId
        ? msg.senderId === myId
        : (!hasDeleted && myU && normalizeUsername(msg.senderUsername) === myU);
      if (isFromMe) continue;

      if (myId && Array.isArray(msg.readByIds) && msg.readByIds.includes(myId)) {
        continue;
      }
      if (!hasDeleted && myU && Array.isArray(msg.readBy) && msg.readBy.map(normalizeUsername).includes(myU)) {
        continue;
      }

      if (lastReadTime > 0 && msg.createdAt) {
        const msgTime = new Date(msg.createdAt).getTime();
        if (msgTime <= lastReadTime) {
          continue;
        }
      }

      unreadCount++;
    }

    if (!hasDeleted && myU && conv.unreadCountBy && typeof conv.unreadCountBy[myU] === 'number') {
      return conv.unreadCountBy[myU];
    }
    return unreadCount;
  }

  if (myId && conv.unreadCountById && typeof conv.unreadCountById[myId] === 'number') {
    return Math.max(0, conv.unreadCountById[myId]);
  }
  if (!hasDeleted && myU && conv.unreadCountBy && typeof conv.unreadCountBy[myU] === 'number') {
    return Math.max(0, conv.unreadCountBy[myU]);
  }
  return 0;
}
