import http from "node:http";
import { Socket } from "node:net";
import type { Express } from "express";

export interface TestRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
}

export async function invokeApp(
  app: Express,
  url: string,
  options: TestRequestOptions = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const socket = new Socket();
  const req = new http.IncomingMessage(socket);
  req.method = options.method ?? "GET";
  req.url = url;

  const headers: Record<string, string> = {
    host: "localhost",
  };
  if (options.headers) {
    for (const [k, v] of Object.entries(options.headers)) {
      headers[k.toLowerCase()] = v;
    }
  }

  let payloadBuffer: Buffer | null = null;
  if (options.body !== undefined) {
    if (typeof options.body === "string") {
      payloadBuffer = Buffer.from(options.body, "utf8");
      if (!headers["content-type"]) {
        headers["content-type"] = "text/csv; charset=utf-8";
      }
    } else {
      payloadBuffer = Buffer.from(JSON.stringify(options.body), "utf8");
      if (!headers["content-type"]) {
        headers["content-type"] = "application/json";
      }
    }
    headers["content-length"] = String(payloadBuffer.byteLength);
  }

  req.headers = headers;

  const res = new http.ServerResponse(req);
  const chunks: Buffer[] = [];
  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);

  res.write = ((chunk: unknown, ...args: unknown[]) => {
    if (chunk) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    }
    return (origWrite as (...a: unknown[]) => boolean)(chunk, ...args);
  }) as typeof res.write;

  await new Promise<void>((resolve, reject) => {
    res.end = ((chunk?: unknown, ...args: unknown[]) => {
      if (chunk && typeof chunk !== "function") {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      const result = (origEnd as (...a: unknown[]) => typeof res)(chunk, ...args);
      resolve();
      return result;
    }) as typeof res.end;

    res.on("error", reject);
    app(req, res);
    if (payloadBuffer) {
      req.push(payloadBuffer);
    }
    req.push(null);
  });

  const raw = Buffer.concat(chunks).toString("utf8");
  const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  return { status: res.statusCode, body };
}
