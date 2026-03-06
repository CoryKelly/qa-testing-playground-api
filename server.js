const express = require("express");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const { z } = require("zod");
const { Low } = require("lowdb");
const { JSONFile } = require("lowdb/node");
const { nanoid } = require("nanoid");

const app = express();
app.use(cors());
app.use(express.json());

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || "dev_secret_change_me";

const adapter = new JSONFile("db.json");
const db = new Low(adapter, { users: [], products: [], orders: [] });

async function initDb() {
  await db.read();
  db.data ||= { users: [], products: [], orders: [] };

  // One-time: set passwordHash for seeded users if empty
  let changed = false;
  for (const u of db.data.users) {
    if (!u.passwordHash) {
      u.passwordHash = bcrypt.hashSync("Password123!", 10);
      changed = true;
    }
  }
  if (changed) await db.write();
}

function sendError(res, status, message, details) {
  return res.status(status).json({ error: message, details });
}

function authRequired(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return sendError(res, 401, "Missing Bearer token");
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    return next();
  } catch {
    return sendError(res, 401, "Invalid or expired token");
  }
}

function getQueryOptions(req) {
  const page = Math.max(parseInt(req.query.page || "1", 10), 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit || "10", 10), 1), 50);
  const sort = String(req.query.sort || "createdAt");
  const order = String(req.query.order || "desc").toLowerCase() === "asc" ? "asc" : "desc";
  const q = req.query.q ? String(req.query.q).toLowerCase() : null;
  return { page, limit, sort, order, q };
}

function paginate(items, { page, limit, sort, order, q }, searchableFields = []) {
  let filtered = items;

  // simple text search
  if (q && searchableFields.length) {
    filtered = filtered.filter((it) =>
      searchableFields.some((f) => String(it[f] || "").toLowerCase().includes(q))
    );
  }

  // sort
  filtered.sort((a, b) => {
    const av = a[sort];
    const bv = b[sort];
    if (av === undefined || bv === undefined) return 0;
    if (av < bv) return order === "asc" ? -1 : 1;
    if (av > bv) return order === "asc" ? 1 : -1;
    return 0;
  });

  const total = filtered.length;
  const start = (page - 1) * limit;
  const data = filtered.slice(start, start + limit);

  return {
    meta: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 },
    data
  };
}

/** Schemas */
const registerSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(8),
  role: z.enum(["admin", "user"]).optional()
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1)
});

const userCreateSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  role: z.enum(["admin", "user"]).default("user")
});

const productSchema = z.object({
  name: z.string().min(1),
  description: z.string().default(""),
  price: z.number().nonnegative(),
  inStock: z.boolean().default(true)
});

const orderSchema = z.object({
  userId: z.string().min(1),
  items: z.array(z.object({ productId: z.string().min(1), quantity: z.number().int().min(1) })).min(1),
  status: z.enum(["pending", "shipped", "delivered"]).default("pending")
});

/** Health */
app.get("/status", async (_req, res) => {
  return res.json({ status: "ok" });
});

/**
 * TEST RESET ENDPOINT (dev only)
 * - Resets db.json back to seed data so Cypress runs are repeatable.
 * - Protected by an optional header: x-test-reset-key (if you set TEST_RESET_KEY env var).
 */
const seedData = require("./seed.json");
app.post("/test/reset", async (req, res) => {
  const configuredKey = process.env.TEST_RESET_KEY;
  if (configuredKey) {
    const sentKey = req.headers["x-test-reset-key"];
    if (!sentKey || String(sentKey) !== String(configuredKey)) {
      return sendError(res, 401, "Missing or invalid x-test-reset-key");
    }
  }

  // Deep copy seed data, and ensure seeded users have password hashes
  const data = JSON.parse(JSON.stringify(seedData));
  for (const u of data.users) {
    if (!u.passwordHash) {
      u.passwordHash = bcrypt.hashSync("Password123!", 10);
    }
  }

  db.data = data;
  await db.write();

  return res.json({ reset: true, users: data.users.length, products: data.products.length, orders: data.orders.length });
});

/** Auth */
app.post("/auth/register", async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Validation failed", parsed.error.flatten());

  await db.read();
  const { name, email, password, role } = parsed.data;

  const existing = db.data.users.find((u) => u.email.toLowerCase() === email.toLowerCase());
  if (existing) return sendError(res, 409, "Email already registered");

  const now = new Date().toISOString();
  const user = {
    id: `u_${nanoid(8)}`,
    name,
    email,
    role: role || "user",
    passwordHash: await bcrypt.hash(password, 10),
    createdAt: now
  };

  db.data.users.push(user);
  await db.write();

  return res.status(201).json({ id: user.id, name: user.name, email: user.email, role: user.role, createdAt: user.createdAt });
});

app.post("/auth/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Validation failed", parsed.error.flatten());

  await db.read();
  const { email, password } = parsed.data;

  const user = db.data.users.find((u) => u.email.toLowerCase() === email.toLowerCase());
  if (!user) return sendError(res, 401, "Invalid credentials");

  const ok = await bcrypt.compare(password, user.passwordHash);
  if (!ok) return sendError(res, 401, "Invalid credentials");

  const token = jwt.sign({ sub: user.id, role: user.role, email: user.email }, JWT_SECRET, { expiresIn: "7d" });
  return res.json({ accessToken: token });
});

/** Users CRUD (auth required) */
app.get("/users", authRequired, async (req, res) => {
  await db.read();
  const opts = getQueryOptions(req);
  const result = paginate(
    db.data.users.map(({ passwordHash, ...safe }) => safe),
    opts,
    ["name", "email", "role"]
  );
  return res.json(result);
});

app.get("/users/:id", authRequired, async (req, res) => {
  await db.read();
  const user = db.data.users.find((u) => u.id === req.params.id);
  if (!user) return sendError(res, 404, "User not found");
  const { passwordHash, ...safe } = user;
  return res.json(safe);
});

app.post("/users", authRequired, async (req, res) => {
  const parsed = userCreateSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Validation failed", parsed.error.flatten());

  await db.read();
  const { name, email, role } = parsed.data;

  const existing = db.data.users.find((u) => u.email.toLowerCase() === email.toLowerCase());
  if (existing) return sendError(res, 409, "Email already exists");

  const now = new Date().toISOString();
  const user = {
    id: `u_${nanoid(8)}`,
    name,
    email,
    role,
    passwordHash: await bcrypt.hash("Password123!", 10),
    createdAt: now
  };

  db.data.users.push(user);
  await db.write();

  const { passwordHash, ...safe } = user;
  return res.status(201).json(safe);
});

app.put("/users/:id", authRequired, async (req, res) => {
  const parsed = userCreateSchema.partial().safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Validation failed", parsed.error.flatten());

  await db.read();
  const user = db.data.users.find((u) => u.id === req.params.id);
  if (!user) return sendError(res, 404, "User not found");

  if (parsed.data.email) {
    const emailExists = db.data.users.some(
      (u) => u.id !== user.id && u.email.toLowerCase() === parsed.data.email.toLowerCase()
    );
    if (emailExists) return sendError(res, 409, "Email already exists");
  }

  Object.assign(user, parsed.data);
  await db.write();

  const { passwordHash, ...safe } = user;
  return res.json(safe);
});

app.delete("/users/:id", authRequired, async (req, res) => {
  await db.read();
  const idx = db.data.users.findIndex((u) => u.id === req.params.id);
  if (idx === -1) return sendError(res, 404, "User not found");
  db.data.users.splice(idx, 1);
  await db.write();
  return res.status(204).send();
});

/** Products CRUD (GET is public, writes require auth) */
app.get("/products", async (req, res) => {
  await db.read();
  const opts = getQueryOptions(req);

  // filter: inStock=true/false
  let items = [...db.data.products];
  if (req.query.inStock !== undefined) {
    const val = String(req.query.inStock).toLowerCase() === "true";
    items = items.filter((p) => p.inStock === val);
  }

  const result = paginate(items, opts, ["name", "description"]);
  return res.json(result);
});

app.get("/products/:id", async (req, res) => {
  await db.read();
  const product = db.data.products.find((p) => p.id === req.params.id);
  if (!product) return sendError(res, 404, "Product not found");
  return res.json(product);
});

app.post("/products", authRequired, async (req, res) => {
  const parsed = productSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Validation failed", parsed.error.flatten());

  await db.read();
  const now = new Date().toISOString();
  const product = { id: `p_${nanoid(8)}`, ...parsed.data, createdAt: now };

  db.data.products.push(product);
  await db.write();
  return res.status(201).json(product);
});

app.put("/products/:id", authRequired, async (req, res) => {
  const parsed = productSchema.partial().safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Validation failed", parsed.error.flatten());

  await db.read();
  const product = db.data.products.find((p) => p.id === req.params.id);
  if (!product) return sendError(res, 404, "Product not found");

  Object.assign(product, parsed.data);
  await db.write();
  return res.json(product);
});

app.delete("/products/:id", authRequired, async (req, res) => {
  await db.read();
  const idx = db.data.products.findIndex((p) => p.id === req.params.id);
  if (idx === -1) return sendError(res, 404, "Product not found");
  db.data.products.splice(idx, 1);
  await db.write();
  return res.status(204).send();
});

/** Orders CRUD (auth required) */
app.get("/orders", authRequired, async (req, res) => {
  await db.read();
  const opts = getQueryOptions(req);

  // filter by userId or status
  let items = [...db.data.orders];
  if (req.query.userId) items = items.filter((o) => o.userId === String(req.query.userId));
  if (req.query.status) items = items.filter((o) => o.status === String(req.query.status));

  const result = paginate(items, opts, ["status", "userId"]);
  return res.json(result);
});

app.get("/orders/:id", authRequired, async (req, res) => {
  await db.read();
  const order = db.data.orders.find((o) => o.id === req.params.id);
  if (!order) return sendError(res, 404, "Order not found");
  return res.json(order);
});

app.post("/orders", authRequired, async (req, res) => {
  const parsed = orderSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Validation failed", parsed.error.flatten());

  await db.read();

  const { userId, items, status } = parsed.data;

  const user = db.data.users.find((u) => u.id === userId);
  if (!user) return sendError(res, 400, "Invalid userId");

  for (const it of items) {
    const product = db.data.products.find((p) => p.id === it.productId);
    if (!product) return sendError(res, 400, `Invalid productId: ${it.productId}`);
    if (!product.inStock) return sendError(res, 400, `Product out of stock: ${it.productId}`);
  }

  const now = new Date().toISOString();
  const orderObj = { id: `o_${nanoid(8)}`, userId, items, status, createdAt: now };

  db.data.orders.push(orderObj);
  await db.write();
  return res.status(201).json(orderObj);
});

app.patch("/orders/:id", authRequired, async (req, res) => {
  const patchSchema = z.object({
    status: z.enum(["pending", "shipped", "delivered"]).optional()
  });
  const parsed = patchSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, "Validation failed", parsed.error.flatten());

  await db.read();
  const order = db.data.orders.find((o) => o.id === req.params.id);
  if (!order) return sendError(res, 404, "Order not found");

  Object.assign(order, parsed.data);
  await db.write();
  return res.json(order);
});

app.delete("/orders/:id", authRequired, async (req, res) => {
  await db.read();
  const idx = db.data.orders.findIndex((o) => o.id === req.params.id);
  if (idx === -1) return sendError(res, 404, "Order not found");
  db.data.orders.splice(idx, 1);
  await db.write();
  return res.status(204).send();
});

/** Start */
initDb().then(() => {
  app.listen(PORT, () => {
    console.log(`QA Practice API running on http://localhost:${PORT}`);
    console.log(`Seed login: cory@test.com / Password123!`);
    console.log(`Reset endpoint: POST http://localhost:${PORT}/test/reset`);
  });
});
