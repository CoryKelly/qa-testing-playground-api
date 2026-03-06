# QA Practice API (CRUD + Auth + Reset)

A small local REST API for practicing Cypress (or Postman/Playwright) API automation.

## What you get

- ✅ CRUD endpoints: Users, Products, Orders
- ✅ JWT auth (register/login)
- ✅ Pagination + sorting + simple search
- ✅ Filters (ex: `products?inStock=true`, `orders?status=pending`)
- ✅ Proper HTTP status codes + readable error JSON
- ✅ **Reset endpoint** for repeatable Cypress runs

---

## Requirements

- Node.js 18+ (Node 20+ recommended)
- npm

---

## Setup

1) Download/unzip this folder into your workspace

2) Install dependencies:

```bash
npm install
```

3) Start the API:

```bash
npm run dev
```

You should see:

- API: `http://localhost:3000`
- Seed login: `cory@test.com` / `Password123!`

---

## Quick endpoints

### Health
- GET `http://localhost:3000/status`

### Auth
- POST `http://localhost:3000/auth/register`
- POST `http://localhost:3000/auth/login`

### Users (auth required)
- GET `/users`
- GET `/users/:id`
- POST `/users`
- PUT `/users/:id`
- DELETE `/users/:id`

### Products (GET public, writes auth required)
- GET `/products`
- GET `/products/:id`
- POST `/products`
- PUT `/products/:id`
- DELETE `/products/:id`

### Orders (auth required)
- GET `/orders`
- GET `/orders/:id`
- POST `/orders`
- PATCH `/orders/:id`
- DELETE `/orders/:id`

---

## Pagination / sorting / search

Most list endpoints support:

- `page` (default 1)
- `limit` (default 10, max 50)
- `sort` (default `createdAt`)
- `order` (`asc` or `desc`, default `desc`)
- `q` (simple text search on a couple fields)

Example:

`GET /products?page=1&limit=5&q=usb&sort=price&order=asc`

---

## Filters

### Products
- `GET /products?inStock=true`

### Orders
- `GET /orders?status=pending`
- `GET /orders?userId=u_2`

---

## Reset endpoint (for stable tests)

### What it does
Resets the API data back to the seed data in `seed.json`.

### Endpoint
- POST `http://localhost:3000/test/reset`

### Optional safety key
If you want to protect it, set an environment variable:

```bash
export TEST_RESET_KEY="my-secret"
```

Then your reset request must include the header:

- `x-test-reset-key: my-secret`

---

## Cypress examples

### 1) Reset before your suite
```js
before(() => {
  cy.request("POST", "http://localhost:3000/test/reset");
});
```

### 2) Login and store token
```js
cy.request("POST", "http://localhost:3000/auth/login", {
  email: "cory@test.com",
  password: "Password123!"
}).then((res) => {
  expect(res.status).to.eq(200);
  Cypress.env("token", res.body.accessToken);
});
```

### 3) Authenticated request example
```js
cy.request({
  method: "POST",
  url: "http://localhost:3000/products",
  headers: { Authorization: `Bearer ${Cypress.env("token")}` },
  body: { name: "Mouse", description: "Wireless", price: 19.99, inStock: true }
}).then((res) => {
  expect(res.status).to.eq(201);
});
```

---

## Seed credentials

- Email: `cory@test.com`
- Password: `Password123!`

Change these in `seed.json` if you want, then run reset to reload.
