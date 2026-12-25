import path from "path";
import dotenv from "dotenv";

// Load .env from monorepo root or server directory
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config();

import express from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import cookieParser from "cookie-parser";
import { prisma } from "./lib/prisma";
import { publicRouter } from "./routes/public";
import { authRouter } from "./routes/auth";
import { googleRouter } from "./routes/google";
import { adminRouter } from "./routes/admin";
import { candidatesRouter } from "./routes/candidates";
import { bookingsRouter } from "./routes/bookings";
import { studentRouter } from "./routes/student";
import { adminStudentsRouter } from "./routes/adminStudents";
import { interviewsLookupRouter } from "./routes/interviewsLookup";

const app = express();
app.set("trust proxy", 1);
const PORT = Number(process.env.PORT || 5000);
const FRONTEND_URL = (
  process.env.FRONTEND_URL || "http://localhost:5173"
).replace(/\/+$/, "");

app.use(helmet());
app.use(compression());
app.use(
  cors({
    origin: FRONTEND_URL,
    credentials: true,
  })
);
app.use(express.json());
app.use(cookieParser());

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "trainify-interview-server" });
});

app.get("/api/health/warm", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ ok: true, db: "warm" });
  } catch {
    res.status(503).json({ ok: false, db: "cold" });
  }
});

app.use("/api/public", publicRouter);
app.use("/api/auth", authRouter);
app.use("/api/google", googleRouter);
app.use("/api/admin", adminRouter);
app.use("/api/admin", adminStudentsRouter);
app.use("/api/student", studentRouter);
app.use("/api/candidates", candidatesRouter);
app.use("/api/bookings", bookingsRouter);
app.use("/api/v1/interviews", interviewsLookupRouter);

app.listen(PORT, () => {
  console.log(`Trainify Interview Server running on http://localhost:${PORT}`);
});
