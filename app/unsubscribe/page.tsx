"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { api, ApiError } from "../lib/api";

function UnsubscribeResult() {
  const token = useSearchParams().get("token") || "";
  const [status, setStatus] = useState<"pending" | "done" | "error">("pending");
  const [message, setMessage] = useState("Unsubscribing…");

  useEffect(() => {
    if (!token) return;
    api
      .unsubscribe(token)
      .then((result) => {
        setStatus("done");
        setMessage(result.status === "not_subscribed" ? "That email is not on the list." : "You have been unsubscribed.");
      })
      .catch((err) => {
        setStatus("error");
        setMessage(err instanceof ApiError ? err.message : "Could not reach the server. Try again in a moment.");
      });
  }, [token]);

  return (
    <main className="mx-auto max-w-xl px-6 py-24">
      <p className="label-caps">LAMT Email List</p>
      <h1 className="mt-2 text-3xl font-extrabold text-[var(--color-text)]">
        {!token ? "Something went wrong" : status === "done" ? "Unsubscribed" : status === "error" ? "Something went wrong" : "Unsubscribing"}
      </h1>
      <p className="mt-4 text-[var(--color-text-secondary)]">
        {!token ? "This unsubscribe link is missing its token." : message}
      </p>
      <p className="mt-6 text-sm text-[var(--color-text-muted)]">
        Need help? Email <a className="underline" href="mailto:info@lamt.net">info@lamt.net</a>.
      </p>
    </main>
  );
}

export default function UnsubscribePage() {
  return (
    <Suspense fallback={null}>
      <UnsubscribeResult />
    </Suspense>
  );
}
