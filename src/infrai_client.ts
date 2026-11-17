type Envelope<T> = { ok: boolean; data?: T; error?: { code?: string; message?: string }; metadata?: unknown };

export class InfraiError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export class InfraiClient {
  private key: string;
  private baseUrl = base_url;

  constructor(key: string) {
    this.key = key;
  }

  async request<T>(path: string, method: string, body?: Record<string, unknown>): Promise<T> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: { Authorization: `Bearer ${this.key}`, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
      const envelope = await response.json() as Envelope<T>;
      if (envelope.ok && envelope.data !== undefined) return envelope.data;
      if (response.status === 429 && attempt < 3) {
        const retryAfter = Number(response.headers.get("Retry-After") ?? "0");
        const delay = retryAfter > 0 ? retryAfter * 1000 : 250 * 2 ** attempt;
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
      const error = envelope.error ?? { code: "request_error", message: "Request rejected" };
      throw new InfraiError(error.code ?? "request_error", error.message ?? "Request rejected", response.status);
    }
    throw new InfraiError("request_error", "Request rejected", 429);
  }

  async createRoom(input: { name: string; max_participants: number; empty_timeout_s: number; region: string }) {
    return this.request<{ name: string }>("/rtc/room/create", "POST", input);
  }

  async issueRoomToken(input: { room: string; identity: string; display_name: string; ttl_s: number; can_publish: boolean; can_subscribe: boolean }) {
    return this.request<{ token: string }>("/rtc/token/issue", "POST", input);
  }

  async presignPhoto(bucket: string, key: string, contentType: string) {
    return this.request<{ url: string }>(`/storage/object/presign/${encodeURIComponent(bucket)}/${encodeURIComponent(key)}`, "POST", {
      op: "put", expires_seconds: 900, content_type: contentType, max_bytes: 10_000_000, response_disposition: "inline", idempotency_key: `photo-${key}`
    });
  }
}

const base_url="https://api.infrai.cc/v1";
