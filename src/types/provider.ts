// 登录流程由服务端保存，浏览器只接收 url 和流程 Cookie。
export interface LoginFlow {
  state: string;
  nonce: string;
  verifier: string;
  browser: string;
  expiresAt: number;
}

export interface ProviderAuth {
  initiateOAuth(): Promise<{ url: string; flow: LoginFlow }>;
  exchangeCode(code: string, flow: LoginFlow): Promise<string>;
  refreshAccessToken(userId: string): Promise<void>;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface MessageSummary {
  id: string;
  threadId: string;
  from: string | null;
  to: string[];
  subject: string;
  internalDate: string;
  labelIds: string[];
  isRead: boolean;
  isStarred: boolean;
  sentByApp: boolean;
  remoteDeleted: boolean;
  snippet: string;
}

export interface Message extends MessageSummary {
  bodyPlain: string | null;
  bodyHtml: string | null;
}

export interface Subscription {
  cursor: string;
  expiresAt: string;
}

export interface EmailProvider extends ProviderAuth {
  listMessages(userId: string, options: {
    cursor?: string; limit: number; label?: string; isRead?: boolean; isStarred?: boolean;
  }): Promise<Page<MessageSummary>>;
  getMessage(userId: string, id: string): Promise<Message>;
  getThread(userId: string, threadId: string): Promise<Message[]>;
  sendMessage(userId: string, input: {
    to: string; subject: string; body: string; threadId?: string; attachmentIds?: string[];
  }): Promise<Message>;
  markAsRead(userId: string, id: string, isRead: boolean): Promise<void>;
  watch(userId: string): Promise<Subscription>;
  renewWatch(userId: string): Promise<Subscription>;
  listChanges(userId: string, since: string, cursor?: string):
    Promise<Page<{ id: string; deleted: boolean }> & { checkpoint: string }>;
}
