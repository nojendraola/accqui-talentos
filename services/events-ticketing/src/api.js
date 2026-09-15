// The Events booking service HTTP surface.
//
// This is the Cloud Run service shape from the architecture: the browser never
// reaches it directly and never holds a database credential. TalentOS calls it
// server-to-server; it re-checks authorization itself rather than trusting a
// caller's word about who is asking.
//
// IN THIS INCREMENT: events, allocation and audit. There is no order, no
// payment, no ticket and no points call here, because none of those exist yet.
//
// Node's own http module, no framework — the service has exactly one runtime
// dependency (`pg`), which keeps its supply chain small enough to read.

import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { EventsRepository } from "./repository.js";
import { AuthenticationError, AuthorizationError } from "./authorization.js";
import { ValidationError } from "./validation.js";

const MAX_BODY_BYTES = 32 * 1024;

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("Request body is too large");
      error.httpStatus = 413; error.code = "payload_too_large";
      throw error;
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Request body is not valid JSON");
    error.httpStatus = 400; error.code = "invalid_request";
    throw error;
  }
}

function send(res, status, body, requestId) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    // Authenticated responses are never cached by an intermediary.
    "cache-control": "private, no-store",
    "x-request-id": requestId,
  });
  res.end(payload);
}

/** One error shape for every failure, and nothing in it that a caller should
 *  not see: no stack, no SQL, no hostname. `requestId` is what a support
 *  conversation quotes; the detail stays in the server log. */
function sendError(res, error, requestId) {
  const status = Number.isInteger(error?.httpStatus) ? error.httpStatus : 500;
  const body = {
    code: error?.code ?? "internal_error",
    message: status === 500 ? "Something went wrong. Please try again." : error.message,
    requestId,
    retryable: status >= 500 || status === 503,
  };
  if (error instanceof ValidationError) body.fields = error.fields;
  if (status === 500) {
    console.error(JSON.stringify({
      severity: "ERROR", requestId,
      errorType: error?.name ?? "UnknownError",
      message: error?.message,
    }));
  }
  send(res, status, body, requestId);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createApp({ pool, authorizer }) {
  const repo = new EventsRepository(pool);

  /** Authorize, and record the refusal when it fails. A denial nobody can see
   *  afterwards is a denial nobody can investigate. */
  async function staff(req, { action, resourceRef, requestId }) {
    try {
      return await authorizer.authorize(req.headers);
    } catch (error) {
      await repo.recordDenied({
        actorRef: error instanceof AuthenticationError ? "unauthenticated" : "unauthorised",
        action, resourceRef, reason: error.message.slice(0, 200), requestId,
      }).catch(() => {});
      throw error;
    }
  }

  return async function handle(req, res) {
    const requestId = req.headers["x-request-id"] || randomUUID();
    const url = new URL(req.url, "http://service.invalid");
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const seg = path.split("/").filter(Boolean);

    try {
      if (req.method === "GET" && path === "/health/live") return send(res, 200, { status: "live" }, requestId);
      if (req.method === "GET" && path === "/health/ready") {
        try {
          await pool.query("select 1");
          return send(res, 200, { status: "ready" }, requestId);
        } catch {
          return send(res, 503, { status: "unavailable" }, requestId);
        }
      }

      // ── Customer discovery ───────────────────────────────────────────────
      // No authorization: a published event is public information. It reads the
      // published_events VIEW, so a draft cannot leak through this path.
      if (req.method === "GET" && path === "/v1/events") {
        const limit = Number.parseInt(url.searchParams.get("limit") ?? "50", 10);
        return send(res, 200, { items: await repo.listPublished({ limit: Number.isSafeInteger(limit) ? limit : 50 }) }, requestId);
      }
      if (req.method === "GET" && seg[0] === "v1" && seg[1] === "events" && seg.length === 3) {
        if (!UUID.test(seg[2])) return send(res, 404, { code: "not_found", message: "Event not found", requestId }, requestId);
        return send(res, 200, await repo.getPublished(seg[2]), requestId);
      }

      // ── Staff administration ─────────────────────────────────────────────
      if (seg[0] === "v1" && seg[1] === "staff" && seg[2] === "events") {
        if (req.method === "GET" && seg.length === 3) {
          await staff(req, { action: "event.list", requestId });
          return send(res, 200, { items: await repo.listAllForStaff({}) }, requestId);
        }
        if (req.method === "POST" && seg.length === 3) {
          const actor = await staff(req, { action: "event.create", requestId });
          const body = await readJson(req);
          return send(res, 201, await repo.createEvent(actor, body, { requestId }), requestId);
        }
        if (seg.length >= 4) {
          const eventId = seg[3];
          if (!UUID.test(eventId)) {
            await staff(req, { action: "event.read", requestId });
            return send(res, 404, { code: "not_found", message: "Event not found", requestId }, requestId);
          }
          if (req.method === "GET" && seg.length === 4) {
            await staff(req, { action: "event.read", resourceRef: eventId, requestId });
            return send(res, 200, await repo.getForStaff(eventId), requestId);
          }
          if (req.method === "PATCH" && seg.length === 4) {
            const actor = await staff(req, { action: "event.update", resourceRef: eventId, requestId });
            const body = await readJson(req);
            const { expectedVersion, ...fields } = body;
            return send(res, 200, await repo.updateEvent(actor, eventId, fields, { expectedVersion, requestId }), requestId);
          }
          if (req.method === "POST" && seg[4] === "allocation" && seg.length === 5) {
            const actor = await staff(req, { action: "event.allocation.set", resourceRef: eventId, requestId });
            const body = await readJson(req);
            return send(res, 200, await repo.setAllocation(actor, eventId, body.allocation, { requestId }), requestId);
          }
          if (req.method === "POST" && seg[4] === "transitions" && seg.length === 5) {
            const actor = await staff(req, { action: "event.transition", resourceRef: eventId, requestId });
            const body = await readJson(req);
            const to = body.to;
            if (!["PUBLISHED", "SALES_CLOSED", "CANCELLED"].includes(to)) {
              return send(res, 422, { code: "invalid_request", message: "to must be PUBLISHED, SALES_CLOSED or CANCELLED", requestId }, requestId);
            }
            return send(res, 200, await repo.transition(actor, eventId, to, {
              expectedVersion: body.expectedVersion, reason: body.reason, requestId }), requestId);
          }
          if (req.method === "GET" && seg[4] === "audit" && seg.length === 5) {
            await staff(req, { action: "event.audit.read", resourceRef: eventId, requestId });
            return send(res, 200, { items: await repo.recentAudit(eventId) }, requestId);
          }
        }
      }

      return send(res, 404, { code: "not_found", message: "Not found", requestId }, requestId);
    } catch (error) {
      if (error instanceof AuthenticationError || error instanceof AuthorizationError) {
        return sendError(res, error, requestId);
      }
      // A database CHECK or trigger that the code layer did not catch first is
      // still a refusal, not a crash: surface it as a conflict with its own
      // message rather than a 500 that says nothing.
      if (error?.code === "23514" || error?.code === "23P01" || error?.routine === "ExecConstraints") {
        return sendError(res, Object.assign(new Error(error.message.split("\n")[0]), {
          httpStatus: 409, code: "constraint_violation" }), requestId);
      }
      return sendError(res, error, requestId);
    }
  };
}

export function createHttpServer(options) {
  const handle = createApp(options);
  return createServer((req, res) => { handle(req, res).catch(() => { try { res.destroy(); } catch {} }); });
}
