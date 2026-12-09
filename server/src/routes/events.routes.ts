import { Router } from "express";
import { addClient } from "../lib/events.js";

/** GET /api/events - Server-Sent Events stream of live stock levels. */
const router = Router();

router.get("/", (req, res) => {
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  res.write(`event: ready\ndata: {}\n\n`);
  addClient(res);
});

export default router;
