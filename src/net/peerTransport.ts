// PeerJS 版的傳輸層（瀏覽器專用）。用 PeerJS 公共配對伺服器，房號就是房主的 Peer ID。
import { Peer, type DataConnection } from 'peerjs';
import { makeRoomCode, roomPeerId } from './protocol';
import type { HostEndpoint, Link } from './transport';

const CONNECT_TIMEOUT_MS = 12000;
const ICE_GRACE_MS = 4000;

function wrap(conn: DataConnection, onClosed?: () => void): Link {
  let closed = false;
  const closeCbs: (() => void)[] = [];
  const fireClose = () => {
    if (closed) return;
    closed = true;
    for (const cb of closeCbs) cb();
    onClosed?.();
  };
  conn.on('close', fireClose);
  conn.on('error', fireClose);
  // 對方直接關掉分頁時，DataChannel 的 close 有時很慢才觸發；ICE 斷線就當作離線
  // disconnected 可能會自己恢復，等一下還沒恢復才當作斷線
  const pc = conn.peerConnection;
  let graceTimer = 0;
  if (pc) {
    pc.addEventListener('iceconnectionstatechange', () => {
      const st = pc.iceConnectionState;
      if (st === 'failed' || st === 'closed') fireClose();
      else if (st === 'disconnected') {
        clearTimeout(graceTimer);
        graceTimer = window.setTimeout(() => {
          if (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed') fireClose();
        }, ICE_GRACE_MS);
      }
    });
  }
  return {
    send(msg) {
      if (!closed && conn.open) void conn.send(msg);
    },
    close() {
      conn.close();
      fireClose();
    },
    onMessage(cb) {
      conn.on('data', cb);
    },
    onClose(cb) {
      closeCbs.push(cb);
    },
  };
}

export class PeerError extends Error {
  constructor(
    readonly kind: 'not-found' | 'network' | 'timeout' | 'unsupported',
    message: string,
  ) {
    super(message);
  }
}

function describe(type: string): PeerError {
  if (type === 'peer-unavailable') return new PeerError('not-found', '找不到這個房間，請確認房號。');
  if (type === 'browser-incompatible') return new PeerError('unsupported', '這個瀏覽器不支援 WebRTC 連線。');
  return new PeerError('network', '連線伺服器失敗，請檢查網路後再試一次。');
}

/** 建立房間：取得一個沒被用過的房號。 */
export async function hostRoom(): Promise<{ code: string; endpoint: HostEndpoint }> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = makeRoomCode();
    const peer = new Peer(roomPeerId(code), { debug: 1 });
    const result = await new Promise<'ok' | 'taken' | PeerError>((resolve) => {
      peer.once('open', () => resolve('ok'));
      peer.once('error', (err) => resolve(err.type === 'unavailable-id' ? 'taken' : describe(err.type)));
    });
    if (result === 'taken') {
      peer.destroy();
      continue;
    }
    if (result instanceof PeerError) {
      peer.destroy();
      throw result;
    }
    // 與配對伺服器斷線不影響已建立的 P2P 連線，試著重連就好
    peer.on('disconnected', () => {
      if (!peer.destroyed) peer.reconnect();
    });
    const linkCbs: ((l: Link) => void)[] = [];
    peer.on('connection', (conn) => {
      conn.on('open', () => {
        const link = wrap(conn);
        for (const cb of linkCbs) cb(link);
      });
    });
    return {
      code,
      endpoint: {
        onLink: (cb) => linkCbs.push(cb),
        close: () => peer.destroy(),
      },
    };
  }
  throw new PeerError('network', '無法取得房號，請再試一次。');
}

/** 加入房間：連到房主，成功後回傳 Link。 */
export async function joinRoom(code: string): Promise<Link> {
  const peer = new Peer({ debug: 1 });
  try {
    return await new Promise<Link>((resolve, reject) => {
      const timer = setTimeout(() => reject(new PeerError('timeout', '連線逾時，房主可能不在線上。')), CONNECT_TIMEOUT_MS);
      peer.once('error', (err) => {
        clearTimeout(timer);
        reject(describe(err.type));
      });
      peer.once('open', () => {
        const conn = peer.connect(roomPeerId(code), { reliable: true, serialization: 'json' });
        conn.once('open', () => {
          clearTimeout(timer);
          resolve(wrap(conn, () => peer.destroy()));
        });
      });
    });
  } catch (e) {
    peer.destroy();
    throw e;
  }
}
