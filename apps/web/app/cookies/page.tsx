"use client";

import { useEffect, useState } from "react";

interface CookieCategory {
  key: string;
  name: string;
  description: string;
  required: boolean;
  defaultEnabled: boolean;
  purpose: string | null;
  channel: string | null;
}

export default function CookiesPage() {
  const [categories, setCategories] = useState<CookieCategory[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    async function load() {
      try {
        const response = await fetch("/api/v1/site/cookie-categories");
        if (!response.ok) {
          setError("Cookie categories are unavailable.");
          return;
        }
        setCategories(((await response.json()) as { categories: CookieCategory[] }).categories);
      } catch {
        setError("Cookie categories could not be loaded.");
      }
    }
    void load();
  }, []);

  return (
    <>
      <h1>Cookie preferences</h1>
      <p>
        Necessary storage is always on. Optional analytics and marketing categories start denied
        until you accept them; declined scripts never make a request.
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <ul>
        {categories.map((category) => (
          <li key={category.key}>
            <strong>{category.name}</strong> ({category.key}) —{" "}
            {category.required
              ? "Always on"
              : category.defaultEnabled
                ? "Default on"
                : "Default off"}
            : {category.description}
            {category.purpose
              ? ` Manage consent for ${category.purpose} (${category.channel ?? "web"}).`
              : ""}
          </li>
        ))}
      </ul>
      <p>
        <a href="/preferences">Manage privacy preferences</a> · <a href="/">Home</a>
      </p>
    </>
  );
}
