const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type"
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json; charset=utf-8"
    }
  });
}

const clean = (value, max) => String(value ?? "").trim().slice(0, max);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    // GET REVIEWS
    if (url.pathname === "/reviews" && request.method === "GET") {
      const creator = url.searchParams.get("creator");

      if (!creator || creator.length > 100) {
        return json({ error: "Invalid creator." }, 400);
      }

      const { results = [] } = await env.DB.prepare(
        "SELECT display_name, rating, comment, created_at FROM reviews WHERE creator_id = ? ORDER BY created_at DESC LIMIT 200"
      ).bind(creator).all();

      const { avg = null } = await env.DB.prepare(
        "SELECT AVG(rating) AS avg FROM reviews WHERE creator_id = ?"
      ).bind(creator).first() || {};

      return json({
        reviews: results,
        average: avg ? Number(avg) : 0
      });
    }

    // POST REVIEW
    if (url.pathname === "/reviews" && request.method === "POST") {
      let body;

      try {
        body = await request.json();
      } catch {
        return json({ error: "Invalid JSON." }, 400);
      }

      const creator = clean(body.creator_id, 100);
      const reviewer = clean(body.reviewer_id, 100);
      const name = clean(body.display_name, 30);
      const comment = clean(body.comment, 400);
      const rating = Number(body.rating);

      if (
        !/^[a-z0-9-]{1,100}$/i.test(creator) ||
        reviewer.length < 10 ||
        reviewer.length > 100 ||
        !name ||
        !Number.isInteger(rating) ||
        rating < 1 ||
        rating > 5
      ) {
        return json({ error: "Please check the name and rating." }, 400);
      }

      try {
        await env.DB.prepare(
          "INSERT INTO reviews (creator_id, reviewer_id, display_name, rating, comment, created_at) VALUES (?, ?, ?, ?, ?, datetime('now'))"
        ).bind(
          creator,
          reviewer,
          name,
          rating,
          comment
        ).run();
      } catch (error) {
        if (String(error).includes("UNIQUE")) {
          return json({
            error: "A review from this browser already exists for this creator."
          }, 409);
        }

        return json({ error: "Could not save review." }, 500);
      }

      return json({ ok: true }, 201);
    }

    // POST CANCELLATION REQUEST
    if (
      url.pathname.replace(/\/+$/, "").endsWith("/cancellations") &&
      request.method === "POST"
    ) {
      let body;

      try {
        body = await request.json();
      } catch {
        return json({ error: "Invalid data." }, 400);
      }

      // Honeypot anti-spam
      if (clean(body.website, 200)) {
        return json({ ok: true }, 201);
      }

      const fullName = clean(body.full_name, 120);
      const email = clean(body.email, 254).toLowerCase();
      const creatorName = clean(body.creator_name, 120);

      // ONLY THE EMAIL ADDRESS IS REQUIRED
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return json({
          error: "Please enter a valid subscription email address."
        }, 400);
      }

      const requestRef = "CZ-" + crypto.randomUUID()
        .slice(0, 8)
        .toUpperCase();

      try {
        await env.DB.prepare(
          "INSERT INTO cancellation_requests (request_ref, full_name, email, creator_name, created_at, status) VALUES (?, ?, ?, ?, datetime('now'), 'received')"
        ).bind(
          requestRef,
          fullName,
          email,
          creatorName
        ).run();
      } catch (error) {
        return json({
          error: "Your request could not be saved. Please try again."
        }, 500);
      }

      return json({
        ok: true,
        request_ref: requestRef,
        received_at: new Date().toISOString()
      }, 201);
    }

    return json({ error: "Not found." }, 404);
  }
};