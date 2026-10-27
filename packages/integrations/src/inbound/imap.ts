import { ImapFlow } from 'imapflow';

// The shared forwarding mailbox over IMAP (B102). The reader only needs these few operations, so tests
// use an in-memory mailbox with the same interface and never reach the real server. Nothing is ever
// deleted: a handled message is moved to Processed or Rejected, both visible in webmail.

export type ForwardingFolder = 'Processed' | 'Rejected';

export interface ImapMessageRef {
  uid: number;
  sizeBytes: number;
}

export interface ForwardingMailbox {
  /** Opens INBOX; UIDVALIDITY tells whether the stored UIDs still mean the same messages. */
  open(): Promise<{ uidValidity: string }>;
  /** Messages in INBOX with a UID above `afterUid`, oldest first. */
  listAfter(afterUid: number): Promise<ImapMessageRef[]>;
  fetchRaw(uid: number): Promise<Uint8Array | null>;
  /** Moves a message out of INBOX, creating the folder the first time. */
  moveTo(uid: number, folder: ForwardingFolder): Promise<void>;
  close(): Promise<void>;
}

export interface ImapSettings {
  host: string;
  port: number;
  user: string;
  password: string;
}

export class ImapFlowMailbox implements ForwardingMailbox {
  private readonly client: ImapFlow;
  private release: (() => void) | null = null;
  private readonly folders = new Set<string>();

  constructor(settings: ImapSettings) {
    this.client = new ImapFlow({
      host: settings.host,
      port: settings.port,
      secure: settings.port === 993,
      auth: { user: settings.user, pass: settings.password },
      // Its own logs would carry addresses and subjects; failures surface as errors to the caller.
      logger: false,
      connectionTimeout: 20_000,
      greetingTimeout: 15_000,
      socketTimeout: 120_000,
    });
  }

  async open() {
    await this.client.connect();
    const lock = await this.client.getMailboxLock('INBOX');
    this.release = () => lock.release();
    const box = this.client.mailbox;
    if (!box) throw new Error('INBOX could not be opened');
    return { uidValidity: String(box.uidValidity) };
  }

  async listAfter(afterUid: number) {
    // "N:*" always returns the newest message, even below N: filtered again here.
    const out: ImapMessageRef[] = [];
    for await (const m of this.client.fetch(`${afterUid + 1}:*`, { uid: true, size: true }, { uid: true })) {
      if (m.uid > afterUid) out.push({ uid: m.uid, sizeBytes: m.size ?? 0 });
    }
    return out.sort((a, b) => a.uid - b.uid);
  }

  async fetchRaw(uid: number) {
    const m = await this.client.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
    return m && m.source ? new Uint8Array(m.source) : null;
  }

  async moveTo(uid: number, folder: ForwardingFolder) {
    if (!this.folders.has(folder)) {
      const list = await this.client.list();
      if (!list.some((f) => f.path === folder || f.name === folder)) await this.client.mailboxCreate(folder);
      this.folders.add(folder);
    }
    const moved = await this.client.messageMove(String(uid), folder, { uid: true });
    if (!moved) throw new Error(`Message ${uid} could not be moved to ${folder}`);
  }

  async close() {
    this.release?.();
    this.release = null;
    await this.client.logout().catch(() => this.client.close());
  }
}

/** An in-memory mailbox for tests and the offline demo: same behaviour, no network. */
export class MemoryForwardingMailbox implements ForwardingMailbox {
  inbox: Array<{ uid: number; raw: Uint8Array }> = [];
  folders: Record<ForwardingFolder, Array<{ uid: number; raw: Uint8Array }>> = {
    Processed: [],
    Rejected: [],
  };
  uidValidity = '1';
  private nextUid = 1;
  opened = 0;
  closed = 0;
  /** Makes the next `fetchRaw` fail once, to test retries. */
  failNextFetch = false;

  deliver(raw: Uint8Array | string): number {
    const uid = this.nextUid++;
    this.inbox.push({ uid, raw: typeof raw === 'string' ? new TextEncoder().encode(raw) : raw });
    return uid;
  }

  /** The server renumbered the folder (a restore, a migration): new UIDVALIDITY, new UIDs. */
  renumber(uidValidity: string) {
    this.uidValidity = uidValidity;
    this.nextUid = 1;
    this.inbox = this.inbox.map((m) => ({ ...m, uid: this.nextUid++ }));
  }

  async open() {
    this.opened++;
    return { uidValidity: this.uidValidity };
  }

  async listAfter(afterUid: number) {
    return this.inbox
      .filter((m) => m.uid > afterUid)
      .map((m) => ({ uid: m.uid, sizeBytes: m.raw.byteLength }));
  }

  async fetchRaw(uid: number) {
    if (this.failNextFetch) {
      this.failNextFetch = false;
      throw new Error('connection reset');
    }
    return this.inbox.find((m) => m.uid === uid)?.raw ?? null;
  }

  async moveTo(uid: number, folder: ForwardingFolder) {
    const i = this.inbox.findIndex((m) => m.uid === uid);
    if (i < 0) return;
    this.folders[folder].push(this.inbox[i]!);
    this.inbox.splice(i, 1);
  }

  async close() {
    this.closed++;
  }
}
