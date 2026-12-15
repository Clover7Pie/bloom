// 傳輸層介面：會話邏輯只認得這個，不直接碰 PeerJS。
// 正式版用 PeerJS 實作（peerTransport.ts），測試用記憶體版本（MemoryNetwork）。

export interface Link {
  send(msg: unknown): void;
  close(): void;
  onMessage(cb: (msg: unknown) => void): void;
  onClose(cb: () => void): void;
}

export interface HostEndpoint {
  onLink(cb: (link: Link) => void): void;
  close(): void;
}

class MemoryLink implements Link {
  peer!: MemoryLink;
  private msgCbs: ((m: unknown) => void)[] = [];
  private closeCbs: (() => void)[] = [];
  closed = false;

  constructor(private net: MemoryNetwork) {}

  send(msg: unknown) {
    if (this.closed) return;
    // 走一次 JSON，模擬真實序列化
    const data = JSON.stringify(msg);
    const target = this.peer;
    this.net.enqueue(() => {
      if (!target.closed) for (const cb of target.msgCbs) cb(JSON.parse(data));
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.net.enqueue(() => this.fireClose());
    this.net.enqueue(() => {
      if (!this.peer.closed) {
        this.peer.closed = true;
        this.peer.fireClose();
      }
    });
  }

  private fireClose() {
    for (const cb of this.closeCbs) cb();
  }

  onMessage(cb: (msg: unknown) => void) {
    this.msgCbs.push(cb);
  }

  onClose(cb: () => void) {
    this.closeCbs.push(cb);
  }
}

class MemoryEndpoint implements HostEndpoint {
  linkCbs: ((l: Link) => void)[] = [];
  links: MemoryLink[] = [];
  closed = false;

  onLink(cb: (link: Link) => void) {
    this.linkCbs.push(cb);
  }

  close() {
    this.closed = true;
    for (const l of this.links) l.close();
  }
}

/** 記憶體中的假網路：訊息排進佇列，呼叫 flush() 才送達，方便控制時序。 */
export class MemoryNetwork {
  private queue: (() => void)[] = [];

  enqueue(fn: () => void) {
    this.queue.push(fn);
  }

  listen(): HostEndpoint {
    return new MemoryEndpoint();
  }

  connect(endpoint: HostEndpoint): Link {
    const ep = endpoint as MemoryEndpoint;
    const client = new MemoryLink(this);
    const host = new MemoryLink(this);
    client.peer = host;
    host.peer = client;
    if (ep.closed) {
      this.enqueue(() => client.close());
      return client;
    }
    ep.links.push(host);
    this.enqueue(() => {
      for (const cb of ep.linkCbs) cb(host);
    });
    return client;
  }

  /** 送達所有排隊中的訊息（包含送達過程中新產生的）。 */
  flush() {
    for (let guard = 0; this.queue.length > 0 && guard < 100000; guard++) this.queue.shift()!();
  }
}
