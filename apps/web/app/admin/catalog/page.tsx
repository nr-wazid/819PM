"use client";

import { useCallback, useEffect, useState } from "react";

interface Category {
  id: string;
  name: string;
  parentId: string | null;
  position: number;
}

interface Offering {
  serviceId: string;
  locationId: string;
  amount: number | null;
  currency: string;
  visible: boolean;
  version: number;
}

interface ServiceRow {
  service: {
    id: string;
    categoryId: string;
    title: string;
    kind: string;
    pricing: string;
    durationMin: number | null;
    bookable: boolean;
    active: boolean;
  };
  offerings: Offering[];
  missingLocations: string[];
}

interface LocationRow {
  id: string;
  name: string;
  active: boolean;
}

interface PublicCatalog {
  locationId: string;
  locationName: string;
  categories: Array<{
    id: string;
    name: string;
    items: Array<{
      serviceId: string;
      title: string;
      pricing: string;
      bookable: boolean;
      price: { display: string; amount: number | null; offeringVersion: number | null };
      bookingAction: null;
    }>;
  }>;
  missingLocations: string[];
}

export default function CatalogAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [categories, setCategories] = useState<Category[]>([]);
  const [services, setServices] = useState<ServiceRow[]>([]);
  const [locations, setLocations] = useState<LocationRow[]>([]);
  const [categoryForm, setCategoryForm] = useState({ name: "", position: "0" });
  const [serviceForm, setServiceForm] = useState({
    categoryId: "",
    title: "",
    kind: "menu_item",
    pricing: "fixed",
    durationMin: "",
    bookable: false,
  });
  const [offeringForm, setOfferingForm] = useState({
    serviceId: "",
    locationId: "",
    amount: "",
    currency: "USD",
    visible: true,
  });
  const [packageForm, setPackageForm] = useState({
    packageServiceId: "",
    itemServiceId: "",
    units: "1",
  });
  const [previewLocation, setPreviewLocation] = useState("");
  const [preview, setPreview] = useState<PublicCatalog | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [sessionRes, categoriesRes, servicesRes, businessRes] = await Promise.all([
        fetch("/api/auth/get-session", { credentials: "same-origin" }),
        fetch("/api/v1/catalog/categories", { credentials: "same-origin" }),
        fetch("/api/v1/catalog/services", { credentials: "same-origin" }),
        fetch("/api/v1/business", { credentials: "same-origin" }),
      ]);
      const session = (await sessionRes.json().catch(() => null)) as {
        user?: { email?: string };
      } | null;
      if (!session?.user) {
        window.location.assign("/sign-in");
        return;
      }
      setEmail(session.user.email ?? "");
      if (!categoriesRes.ok || !servicesRes.ok) {
        const failure = (await (categoriesRes.ok ? servicesRes : categoriesRes)
          .json()
          .catch(() => null)) as { message?: string } | null;
        setError(failure?.message ?? "Catalog could not be loaded.");
        return;
      }
      const categoryData = (await categoriesRes.json()) as { categories: Category[] };
      const serviceData = (await servicesRes.json()) as { services: ServiceRow[] };
      setCategories(categoryData.categories);
      setServices(serviceData.services);
      setServiceForm((current) => ({
        ...current,
        categoryId: current.categoryId || (categoryData.categories[0]?.id ?? ""),
      }));
      setPackageForm((current) => ({
        ...current,
        packageServiceId:
          current.packageServiceId ||
          serviceData.services.find((row) => row.service.kind === "package")?.service.id ||
          "",
      }));
      if (businessRes.ok) {
        const businessData = (await businessRes.json()) as { locations?: LocationRow[] };
        const activeLocations = (businessData.locations ?? []).filter((entry) => entry.active);
        setLocations(activeLocations);
        setOfferingForm((current) => ({
          ...current,
          serviceId: current.serviceId || (serviceData.services[0]?.service.id ?? ""),
          locationId: current.locationId || (activeLocations[0]?.id ?? ""),
        }));
        setPreviewLocation((current) => current || (activeLocations[0]?.id ?? ""));
      }
    } catch {
      setError("Catalog could not be loaded. Check the connection and reload.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function postJson(path: string, method: string, body: unknown) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(path, {
        method,
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const failure = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(failure?.message ?? "Catalog request failed.");
        return null;
      }
      return (await response.json()) as Record<string, unknown>;
    } catch {
      setError("Catalog request failed. Check the connection and try again.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function createCategory() {
    const result = await postJson("/api/v1/catalog/categories", "POST", {
      name: categoryForm.name.trim(),
      position: Number(categoryForm.position),
    });
    if (result) {
      setMessage("Category created.");
      setCategoryForm({ name: "", position: String(categories.length + 1) });
      await load();
    }
  }

  async function moveCategory(category: Category, direction: "up" | "down") {
    const sorted = [...categories].sort((a, b) => a.position - b.position);
    const index = sorted.findIndex((entry) => entry.id === category.id);
    const swap = sorted[direction === "up" ? index - 1 : index + 1];
    if (!swap) return;
    await postJson(`/api/v1/catalog/categories/${category.id}`, "PUT", {
      position: swap.position,
    });
    await postJson(`/api/v1/catalog/categories/${swap.id}`, "PUT", {
      position: category.position,
    });
    await load();
  }

  async function createService() {
    const result = await postJson("/api/v1/catalog/services", "POST", {
      categoryId: serviceForm.categoryId,
      title: serviceForm.title.trim(),
      kind: serviceForm.kind,
      pricing: serviceForm.pricing,
      durationMin:
        serviceForm.durationMin.trim().length > 0 ? Number(serviceForm.durationMin) : null,
      bookable: serviceForm.bookable,
      active: true,
    });
    if (result) {
      setMessage("Service created.");
      setServiceForm((current) => ({ ...current, title: "", durationMin: "" }));
      await load();
    }
  }

  async function saveOffering() {
    if (!offeringForm.serviceId || !offeringForm.locationId) return;
    const amountText = offeringForm.amount.trim();
    const body: { amount?: number | null; currency: string; visible: boolean } = {
      currency: offeringForm.currency.trim().toUpperCase(),
      visible: offeringForm.visible,
    };
    if (amountText.length > 0) body.amount = Number(amountText);
    const result = await postJson(
      `/api/v1/catalog/services/${offeringForm.serviceId}/offerings/${offeringForm.locationId}`,
      "PUT",
      body,
    );
    if (result) {
      setMessage(`Offering saved at version ${String(result.version)}.`);
      await load();
    }
  }

  async function createPackageLine() {
    if (!packageForm.packageServiceId || !packageForm.itemServiceId) return;
    const result = await postJson(
      `/api/v1/catalog/services/${packageForm.packageServiceId}/package-lines`,
      "POST",
      {
        itemServiceId: packageForm.itemServiceId,
        units: Number(packageForm.units),
      },
    );
    if (result) {
      setMessage("Package line added.");
      await load();
    }
  }

  async function loadPreview() {
    if (!previewLocation) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
        `/api/v1/public/catalog?location=${encodeURIComponent(previewLocation)}&locale=en`,
        { credentials: "same-origin" },
      );
      if (!response.ok) {
        const failure = (await response.json().catch(() => null)) as { message?: string } | null;
        setError(failure?.message ?? "Visitor preview could not be loaded.");
        return;
      }
      setPreview((await response.json()) as PublicCatalog);
    } catch {
      setError("Visitor preview could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Service catalog</h1>
      <p>
        Sortable menu with branch overrides, missing assignment warnings and Visitor preview. Menu
        items publish priced offerings without exposing an appointment control; bookable services
        use M17 booking and quote-priced offerings require an explicit M34 quote before charging.
      </p>
      {loading ? (
        <p role="status">Loading catalog…</p>
      ) : (
        <>
          <p>
            Signed in as <strong>{email}</strong>. <a href="/account">Back to account</a> ·{" "}
            <a href="/catalog">Public catalog</a>
          </p>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          {message ? <p role="status">{message}</p> : null}

          <section aria-labelledby="categories-heading">
            <h2 id="categories-heading">Categories</h2>
            <ul>
              {[...categories]
                .sort((a, b) => a.position - b.position)
                .map((category) => (
                  <li key={category.id}>
                    {category.name} (position {category.position}){" "}
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => void moveCategory(category, "up")}
                    >
                      Move up
                    </button>{" "}
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      onClick={() => void moveCategory(category, "down")}
                    >
                      Move down
                    </button>
                  </li>
                ))}
            </ul>
            <label htmlFor="catalog-category-name">Category name</label>
            <input
              id="catalog-category-name"
              type="text"
              value={categoryForm.name}
              onChange={(event) =>
                setCategoryForm((current) => ({ ...current, name: event.target.value }))
              }
            />
            <label htmlFor="catalog-category-position">Position</label>
            <input
              id="catalog-category-position"
              type="number"
              min={0}
              value={categoryForm.position}
              onChange={(event) =>
                setCategoryForm((current) => ({ ...current, position: event.target.value }))
              }
            />
            <button
              type="button"
              disabled={busy || categoryForm.name.trim().length === 0}
              onClick={() => void createCategory()}
            >
              Create category
            </button>
          </section>

          <section aria-labelledby="services-heading">
            <h2 id="services-heading">Services and menu items</h2>
            <ul>
              {services.map((row) => (
                <li key={row.service.id}>
                  <strong>{row.service.title}</strong> · {row.service.kind} · {row.service.pricing}
                  {row.service.bookable
                    ? ` · bookable ${row.service.durationMin ?? "?"}m`
                    : " · not bookable"}
                  {row.service.active ? "" : " · retired"}
                  {row.offerings.length > 0
                    ? ` · offerings: ${row.offerings
                        .map(
                          (offering) =>
                            `${offering.locationId}=${offering.amount ?? "null"} ${offering.currency} v${offering.version}${offering.visible ? "" : " hidden"}`,
                        )
                        .join(", ")}`
                    : " · no offerings"}
                  {row.missingLocations.length > 0
                    ? ` · missing assignments: ${row.missingLocations.join(", ")}`
                    : ""}
                </li>
              ))}
            </ul>
            <label htmlFor="catalog-service-category">Category</label>
            <select
              id="catalog-service-category"
              value={serviceForm.categoryId}
              onChange={(event) =>
                setServiceForm((current) => ({ ...current, categoryId: event.target.value }))
              }
            >
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
            <label htmlFor="catalog-service-title">Title</label>
            <input
              id="catalog-service-title"
              type="text"
              value={serviceForm.title}
              onChange={(event) =>
                setServiceForm((current) => ({ ...current, title: event.target.value }))
              }
            />
            <label htmlFor="catalog-service-kind">Kind</label>
            <select
              id="catalog-service-kind"
              value={serviceForm.kind}
              onChange={(event) =>
                setServiceForm((current) => ({ ...current, kind: event.target.value }))
              }
            >
              <option value="menu_item">menu_item</option>
              <option value="service">service</option>
              <option value="package">package</option>
            </select>
            <label htmlFor="catalog-service-pricing">Pricing</label>
            <select
              id="catalog-service-pricing"
              value={serviceForm.pricing}
              onChange={(event) =>
                setServiceForm((current) => ({ ...current, pricing: event.target.value }))
              }
            >
              <option value="fixed">fixed</option>
              <option value="starting">starting</option>
              <option value="free">free</option>
              <option value="quote">quote</option>
            </select>
            <label htmlFor="catalog-service-duration">Duration minutes (bookable only)</label>
            <input
              id="catalog-service-duration"
              type="number"
              min={1}
              value={serviceForm.durationMin}
              onChange={(event) =>
                setServiceForm((current) => ({ ...current, durationMin: event.target.value }))
              }
            />
            <label htmlFor="catalog-service-bookable">
              <input
                id="catalog-service-bookable"
                type="checkbox"
                checked={serviceForm.bookable}
                onChange={(event) =>
                  setServiceForm((current) => ({ ...current, bookable: event.target.checked }))
                }
              />{" "}
              Bookable
            </label>
            <button
              type="button"
              disabled={
                busy || serviceForm.title.trim().length === 0 || serviceForm.categoryId.length === 0
              }
              onClick={() => void createService()}
            >
              Create service
            </button>
          </section>

          <section aria-labelledby="offerings-heading">
            <h2 id="offerings-heading">Branch price overrides</h2>
            <label htmlFor="catalog-offering-service">Service</label>
            <select
              id="catalog-offering-service"
              value={offeringForm.serviceId}
              onChange={(event) =>
                setOfferingForm((current) => ({ ...current, serviceId: event.target.value }))
              }
            >
              {services.map((row) => (
                <option key={row.service.id} value={row.service.id}>
                  {row.service.title} ({row.service.pricing})
                </option>
              ))}
            </select>
            <label htmlFor="catalog-offering-location">Branch</label>
            <select
              id="catalog-offering-location"
              value={offeringForm.locationId}
              onChange={(event) =>
                setOfferingForm((current) => ({ ...current, locationId: event.target.value }))
              }
            >
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
            <label htmlFor="catalog-offering-amount">Amount minor units (omit for quote)</label>
            <input
              id="catalog-offering-amount"
              type="number"
              min={0}
              value={offeringForm.amount}
              onChange={(event) =>
                setOfferingForm((current) => ({ ...current, amount: event.target.value }))
              }
            />
            <label htmlFor="catalog-offering-currency">Currency</label>
            <input
              id="catalog-offering-currency"
              type="text"
              maxLength={3}
              value={offeringForm.currency}
              onChange={(event) =>
                setOfferingForm((current) => ({ ...current, currency: event.target.value }))
              }
            />
            <label htmlFor="catalog-offering-visible">
              <input
                id="catalog-offering-visible"
                type="checkbox"
                checked={offeringForm.visible}
                onChange={(event) =>
                  setOfferingForm((current) => ({ ...current, visible: event.target.checked }))
                }
              />{" "}
              Visible at branch
            </label>
            <button type="button" disabled={busy} onClick={() => void saveOffering()}>
              Save branch price
            </button>
          </section>

          <section aria-labelledby="packages-heading">
            <h2 id="packages-heading">Package lines</h2>
            <label htmlFor="catalog-package-service">Package service</label>
            <select
              id="catalog-package-service"
              value={packageForm.packageServiceId}
              onChange={(event) =>
                setPackageForm((current) => ({
                  ...current,
                  packageServiceId: event.target.value,
                }))
              }
            >
              {services.map((row) => (
                <option key={row.service.id} value={row.service.id}>
                  {row.service.title} ({row.service.kind})
                </option>
              ))}
            </select>
            <label htmlFor="catalog-package-item">Included service</label>
            <select
              id="catalog-package-item"
              value={packageForm.itemServiceId}
              onChange={(event) =>
                setPackageForm((current) => ({ ...current, itemServiceId: event.target.value }))
              }
            >
              <option value="">Choose a service</option>
              {services.map((row) => (
                <option key={row.service.id} value={row.service.id}>
                  {row.service.title}
                </option>
              ))}
            </select>
            <label htmlFor="catalog-package-units">Units</label>
            <input
              id="catalog-package-units"
              type="number"
              min={1}
              value={packageForm.units}
              onChange={(event) =>
                setPackageForm((current) => ({ ...current, units: event.target.value }))
              }
            />
            <button
              type="button"
              disabled={busy || packageForm.itemServiceId.length === 0}
              onClick={() => void createPackageLine()}
            >
              Add package line
            </button>
          </section>

          <section aria-labelledby="preview-heading">
            <h2 id="preview-heading">Visitor preview</h2>
            <label htmlFor="catalog-preview-location">Branch</label>
            <select
              id="catalog-preview-location"
              value={previewLocation}
              onChange={(event) => setPreviewLocation(event.target.value)}
            >
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>{" "}
            <button type="button" disabled={busy} onClick={() => void loadPreview()}>
              Load visitor preview
            </button>
            {preview ? (
              <div>
                <p>
                  Preview for {preview.locationName} ({preview.locationId})
                </p>
                {preview.categories.map((category) => (
                  <div key={category.id}>
                    <h3>{category.name}</h3>
                    <ul>
                      {category.items.map((item) => (
                        <li key={item.serviceId}>
                          {item.title} — {item.price.display} ({item.pricing})
                          {item.bookable
                            ? " · bookable (appointment action handled by booking)"
                            : " · no appointment control"}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                {preview.missingLocations.length > 0 ? (
                  <p>
                    Missing offering assignments for bookable services:{" "}
                    {preview.missingLocations.join(", ")}
                  </p>
                ) : null}
              </div>
            ) : null}
          </section>
        </>
      )}
    </>
  );
}
