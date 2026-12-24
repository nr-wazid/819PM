"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/ui/alert";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/ui/card";
import { Checkbox } from "@/ui/checkbox";
import { Field } from "@/ui/field";
import { Input } from "@/ui/input";
import { LinkButton } from "@/ui/link-button";
import { NativeSelect } from "@/ui/native-select";
import { PageHeader } from "@/ui/page-header";
import { StatusMessage } from "@/ui/status-message";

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
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader
        title="Service catalog"
        description="Sortable menu with branch overrides, missing assignment warnings and Visitor preview. Menu items publish priced offerings without exposing an appointment control; bookable services use M17 booking and quote-priced offerings require an explicit M34 quote before charging."
        actions={
          <>
            <LinkButton href="/account" variant="outline">
              Back to account
            </LinkButton>
            <LinkButton href="/catalog" variant="outline">
              Public catalog
            </LinkButton>
          </>
        }
      >
        <p className="my-1 text-sm text-muted-foreground">
          Signed in as <strong>{email}</strong>.
        </p>
      </PageHeader>

      {loading ? (
        <Card>
          <CardContent className="p-5">
            <p role="status" className="my-0 text-sm text-muted-foreground">
              Loading catalog…
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {error ? (
            <Alert variant="destructive">
              <AlertTitle>Catalog action failed</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          {message ? (
            <StatusMessage tone="success" title="Catalog updated">
              {message}
            </StatusMessage>
          ) : null}

          <section aria-labelledby="categories-heading">
            <Card>
              <CardHeader>
                <CardTitle id="categories-heading">Categories</CardTitle>
                <CardDescription>
                  Categories order the public menu. Move rows up or down, then add a new category.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {categories.length === 0 ? (
                  <p className="my-0 text-sm text-muted-foreground">No categories yet.</p>
                ) : (
                  <ul className="m-0 grid list-none gap-2 p-0">
                    {[...categories]
                      .sort((a, b) => a.position - b.position)
                      .map((category) => (
                        <li
                          key={category.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/40 px-3 py-2"
                        >
                          <span className="text-sm font-medium">
                            {category.name}{" "}
                            <span className="font-normal text-muted-foreground">
                              (position {category.position})
                            </span>
                          </span>
                          <span className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="min-h-11 sm:min-h-9"
                              disabled={busy}
                              onClick={() => void moveCategory(category, "up")}
                            >
                              Move up
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="min-h-11 sm:min-h-9"
                              disabled={busy}
                              onClick={() => void moveCategory(category, "down")}
                            >
                              Move down
                            </Button>
                          </span>
                        </li>
                      ))}
                  </ul>
                )}
                <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-[minmax(0,1fr)_8rem_auto] sm:items-end">
                  <Field label="Category name" htmlFor="catalog-category-name" required>
                    <Input
                      id="catalog-category-name"
                      type="text"
                      value={categoryForm.name}
                      onChange={(event) =>
                        setCategoryForm((current) => ({ ...current, name: event.target.value }))
                      }
                    />
                  </Field>
                  <Field label="Position" htmlFor="catalog-category-position">
                    <Input
                      id="catalog-category-position"
                      type="number"
                      min={0}
                      value={categoryForm.position}
                      onChange={(event) =>
                        setCategoryForm((current) => ({
                          ...current,
                          position: event.target.value,
                        }))
                      }
                    />
                  </Field>
                  <Button
                    type="button"
                    disabled={busy || categoryForm.name.trim().length === 0}
                    onClick={() => void createCategory()}
                  >
                    Create category
                  </Button>
                </div>
              </CardContent>
            </Card>
          </section>

          <section aria-labelledby="services-heading">
            <Card>
              <CardHeader>
                <CardTitle id="services-heading">Services and menu items</CardTitle>
                <CardDescription>
                  Menu items, bookable services and packages available across branches.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {services.length === 0 ? (
                  <p className="my-0 text-sm text-muted-foreground">No services yet.</p>
                ) : (
                  <ul className="m-0 grid list-none gap-2 p-0">
                    {services.map((row) => (
                      <li
                        key={row.service.id}
                        className="rounded-lg border border-border bg-background/40 p-3 text-sm"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <strong>{row.service.title}</strong>
                          <Badge variant="outline">{row.service.kind}</Badge>
                          <Badge variant="secondary">{row.service.pricing}</Badge>
                          {row.service.bookable ? (
                            <Badge variant="info">bookable {row.service.durationMin ?? "?"}m</Badge>
                          ) : (
                            <Badge>not bookable</Badge>
                          )}
                          {row.service.active ? (
                            <Badge variant="success">active</Badge>
                          ) : (
                            <Badge variant="warning">retired</Badge>
                          )}
                        </div>
                        <p className="my-1 text-muted-foreground">
                          {row.offerings.length > 0
                            ? `offerings: ${row.offerings
                                .map(
                                  (offering) =>
                                    `${offering.locationId}=${offering.amount ?? "null"} ${offering.currency} v${offering.version}${offering.visible ? "" : " hidden"}`,
                                )
                                .join(", ")}`
                            : "no offerings"}
                        </p>
                        {row.missingLocations.length > 0 ? (
                          <p className="my-0 text-xs font-medium text-warning-subtle-foreground">
                            missing assignments: {row.missingLocations.join(", ")}
                          </p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}

                <div className="grid gap-4 border-t border-border pt-4 sm:grid-cols-2">
                  <Field label="Category" htmlFor="catalog-service-category" required>
                    <NativeSelect
                      id="catalog-service-category"
                      value={serviceForm.categoryId}
                      onChange={(event) =>
                        setServiceForm((current) => ({
                          ...current,
                          categoryId: event.target.value,
                        }))
                      }
                    >
                      {categories.map((category) => (
                        <option key={category.id} value={category.id}>
                          {category.name}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                  <Field label="Title" htmlFor="catalog-service-title" required>
                    <Input
                      id="catalog-service-title"
                      type="text"
                      value={serviceForm.title}
                      onChange={(event) =>
                        setServiceForm((current) => ({ ...current, title: event.target.value }))
                      }
                    />
                  </Field>
                  <Field label="Kind" htmlFor="catalog-service-kind">
                    <NativeSelect
                      id="catalog-service-kind"
                      value={serviceForm.kind}
                      onChange={(event) =>
                        setServiceForm((current) => ({ ...current, kind: event.target.value }))
                      }
                    >
                      <option value="menu_item">menu_item</option>
                      <option value="service">service</option>
                      <option value="package">package</option>
                    </NativeSelect>
                  </Field>
                  <Field label="Pricing" htmlFor="catalog-service-pricing">
                    <NativeSelect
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
                    </NativeSelect>
                  </Field>
                  <Field
                    label="Duration minutes (bookable only)"
                    htmlFor="catalog-service-duration"
                    hint="Required for bookable services; leave blank for menu items."
                  >
                    <Input
                      id="catalog-service-duration"
                      type="number"
                      min={1}
                      value={serviceForm.durationMin}
                      onChange={(event) =>
                        setServiceForm((current) => ({
                          ...current,
                          durationMin: event.target.value,
                        }))
                      }
                    />
                  </Field>
                  <label
                    htmlFor="catalog-service-bookable"
                    className="flex min-h-11 items-end gap-2 pb-2 text-sm font-medium"
                  >
                    <Checkbox
                      id="catalog-service-bookable"
                      checked={serviceForm.bookable}
                      onChange={(event) =>
                        setServiceForm((current) => ({
                          ...current,
                          bookable: event.target.checked,
                        }))
                      }
                    />
                    Bookable
                  </label>
                  <div className="sm:col-span-2">
                    <Button
                      type="button"
                      disabled={
                        busy ||
                        serviceForm.title.trim().length === 0 ||
                        serviceForm.categoryId.length === 0
                      }
                      onClick={() => void createService()}
                    >
                      Create service
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          </section>

          <section aria-labelledby="offerings-heading">
            <Card>
              <CardHeader>
                <CardTitle id="offerings-heading">Branch price overrides</CardTitle>
                <CardDescription>
                  Set a branch-specific price and visibility. Omit the amount for quote pricing.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4 sm:grid-cols-2">
                <Field label="Service" htmlFor="catalog-offering-service">
                  <NativeSelect
                    id="catalog-offering-service"
                    value={offeringForm.serviceId}
                    onChange={(event) =>
                      setOfferingForm((current) => ({
                        ...current,
                        serviceId: event.target.value,
                      }))
                    }
                  >
                    {services.map((row) => (
                      <option key={row.service.id} value={row.service.id}>
                        {row.service.title} ({row.service.pricing})
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
                <Field label="Branch" htmlFor="catalog-offering-location">
                  <NativeSelect
                    id="catalog-offering-location"
                    value={offeringForm.locationId}
                    onChange={(event) =>
                      setOfferingForm((current) => ({
                        ...current,
                        locationId: event.target.value,
                      }))
                    }
                  >
                    {locations.map((location) => (
                      <option key={location.id} value={location.id}>
                        {location.name}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
                <Field
                  label="Amount minor units (omit for quote)"
                  htmlFor="catalog-offering-amount"
                  hint="For example 4900 for 49.00 in the selected currency."
                >
                  <Input
                    id="catalog-offering-amount"
                    type="number"
                    min={0}
                    value={offeringForm.amount}
                    onChange={(event) =>
                      setOfferingForm((current) => ({ ...current, amount: event.target.value }))
                    }
                  />
                </Field>
                <Field label="Currency" htmlFor="catalog-offering-currency">
                  <Input
                    id="catalog-offering-currency"
                    type="text"
                    maxLength={3}
                    value={offeringForm.currency}
                    onChange={(event) =>
                      setOfferingForm((current) => ({ ...current, currency: event.target.value }))
                    }
                  />
                </Field>
                <label
                  htmlFor="catalog-offering-visible"
                  className="flex min-h-11 items-center gap-2 text-sm font-medium sm:col-span-2"
                >
                  <Checkbox
                    id="catalog-offering-visible"
                    checked={offeringForm.visible}
                    onChange={(event) =>
                      setOfferingForm((current) => ({
                        ...current,
                        visible: event.target.checked,
                      }))
                    }
                  />
                  Visible at branch
                </label>
                <div className="sm:col-span-2">
                  <Button type="button" disabled={busy} onClick={() => void saveOffering()}>
                    Save branch price
                  </Button>
                </div>
              </CardContent>
            </Card>
          </section>

          <section aria-labelledby="packages-heading">
            <Card>
              <CardHeader>
                <CardTitle id="packages-heading">Package lines</CardTitle>
                <CardDescription>
                  Include another service in a package with a unit count.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4 sm:grid-cols-3">
                <Field label="Package service" htmlFor="catalog-package-service">
                  <NativeSelect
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
                  </NativeSelect>
                </Field>
                <Field label="Included service" htmlFor="catalog-package-item">
                  <NativeSelect
                    id="catalog-package-item"
                    value={packageForm.itemServiceId}
                    onChange={(event) =>
                      setPackageForm((current) => ({
                        ...current,
                        itemServiceId: event.target.value,
                      }))
                    }
                  >
                    <option value="">Choose a service</option>
                    {services.map((row) => (
                      <option key={row.service.id} value={row.service.id}>
                        {row.service.title}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
                <Field label="Units" htmlFor="catalog-package-units">
                  <Input
                    id="catalog-package-units"
                    type="number"
                    min={1}
                    value={packageForm.units}
                    onChange={(event) =>
                      setPackageForm((current) => ({ ...current, units: event.target.value }))
                    }
                  />
                </Field>
                <div className="sm:col-span-3">
                  <Button
                    type="button"
                    disabled={busy || packageForm.itemServiceId.length === 0}
                    onClick={() => void createPackageLine()}
                  >
                    Add package line
                  </Button>
                </div>
              </CardContent>
            </Card>
          </section>

          <section aria-labelledby="preview-heading">
            <Card>
              <CardHeader>
                <CardTitle id="preview-heading">Visitor preview</CardTitle>
                <CardDescription>
                  Preview the published branch menu without exposing an appointment control for menu
                  items.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap items-end gap-3">
                  <Field
                    label="Branch"
                    htmlFor="catalog-preview-location"
                    className="min-w-48 flex-1"
                  >
                    <NativeSelect
                      id="catalog-preview-location"
                      value={previewLocation}
                      onChange={(event) => setPreviewLocation(event.target.value)}
                    >
                      {locations.map((location) => (
                        <option key={location.id} value={location.id}>
                          {location.name}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void loadPreview()}
                  >
                    Load visitor preview
                  </Button>
                </div>
                {preview ? (
                  <div className="space-y-3 rounded-lg border border-border bg-background/40 p-4">
                    <p className="my-0 text-sm text-muted-foreground">
                      Preview for {preview.locationName} ({preview.locationId})
                    </p>
                    {preview.categories.map((category) => (
                      <div key={category.id}>
                        <h3 className="my-1 text-base font-semibold">{category.name}</h3>
                        <ul className="m-0 grid list-none gap-2 p-0 text-sm">
                          {category.items.map((item) => (
                            <li key={item.serviceId} className="flex flex-wrap items-center gap-2">
                              <span className="font-medium">{item.title}</span>
                              <span>— {item.price.display}</span>
                              <Badge variant="outline">{item.pricing}</Badge>
                              <span className="text-muted-foreground">
                                {item.bookable
                                  ? "· bookable (appointment action handled by booking)"
                                  : "· no appointment control"}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                    {preview.missingLocations.length > 0 ? (
                      <p className="my-0 text-sm font-medium text-warning-subtle-foreground">
                        Missing offering assignments for bookable services:{" "}
                        {preview.missingLocations.join(", ")}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </section>
        </>
      )}
    </div>
  );
}
