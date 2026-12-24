"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";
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

interface BrandIssue {
  code: string;
  severity: "warning" | "error";
  token: string;
  relatedToken: string | null;
  source: string[];
  fallback: string | null;
  ratio: number | null;
  message: string;
}

interface BrandComponents {
  button: { background: string; color: string };
  body: { background: string; color: string; font: string | null };
  heading: { color: string; font: string | null };
}

interface BrandRevision {
  id: string;
  parentId: string | null;
  tokens: Record<string, unknown>;
  resolvedTokens: Record<string, unknown>;
  issues: BrandIssue[];
  components: BrandComponents;
  logoVersionId: string | null;
  state: "draft" | "published" | "superseded";
  createdAt: number;
  updatedAt: number;
  publishedAt: number | null;
  revision: number;
}

interface BrandLogoPreview {
  versionId: string;
  assetId: string;
  title: string;
  alt: string;
  recipe: string;
}

interface BrandFontFace {
  id: string;
  family: string;
  weight: number;
  assetVersionId: string;
  assetId: string;
  rightsRef: string;
  reviewed: boolean;
  available: boolean;
  createdAt: number;
  updatedAt: number;
}

interface BrandIcon {
  key: string;
  assetVersionId: string;
  assetId: string;
  title: string;
  alt: string;
  contentType: string;
  width: number | null;
  height: number | null;
}

interface BrandPreview {
  revision: BrandRevision;
  logo: BrandLogoPreview | null;
  fonts: Array<{
    id: string;
    family: string;
    weight: number;
    assetVersionId: string;
    assetId: string;
  }>;
  icons: Array<{
    key: string;
    assetVersionId: string;
    assetId: string;
    title: string;
    alt: string;
  }>;
}

async function responseError(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as { message?: unknown };
    if (typeof body.message === "string" && body.message.length > 0) return body.message;
  } catch {
    // use fallback
  }
  return fallback;
}

function tokenColor(tokens: Record<string, unknown>, key: string, fallback: string): string {
  const raw = tokens[key];
  if (
    raw !== null &&
    typeof raw === "object" &&
    !Array.isArray(raw) &&
    (raw as { value?: unknown }).value !== undefined
  ) {
    const value = (raw as { value?: unknown }).value;
    return typeof value === "string" ? value : fallback;
  }
  return fallback;
}

export default function BrandAdminPage() {
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [revisions, setRevisions] = useState<BrandRevision[]>([]);
  const [latest, setLatest] = useState<BrandRevision | null>(null);
  const [published, setPublished] = useState<BrandRevision | null>(null);
  const [preview, setPreview] = useState<BrandPreview | null>(null);
  const [_selectedId, setSelectedId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [fonts, setFonts] = useState<BrandFontFace[]>([]);
  const [icons, setIcons] = useState<BrandIcon[]>([]);
  const [fontForm, setFontForm] = useState({
    family: "",
    weight: "400",
    assetVersionId: "",
    rightsRef: "",
    reviewed: false,
  });
  const [iconForm, setIconForm] = useState({ key: "", assetVersionId: "" });
  const [form, setForm] = useState({
    parent: "",
    accent: "#2563eb",
    background: "#ffffff",
    text: "#111111",
    onAccent: "#ffffff",
    buttonBackground: "",
    buttonTextColor: "",
    bodyFont: "sans-serif",
    headingFont: "sans-serif",
    logo: "",
  });

  const loadPreview = useCallback(async (revisionId: string) => {
    if (!revisionId) {
      setPreview(null);
      return;
    }
    try {
      const response = await fetch(
        `/api/v1/brand/revisions/${encodeURIComponent(revisionId)}/preview`,
        {
          credentials: "same-origin",
        },
      );
      if (response.ok) setPreview((await response.json()) as BrandPreview);
      else setPreview(null);
    } catch {
      setPreview(null);
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const sessionResponse = await fetch("/api/auth/get-session", { credentials: "same-origin" });
      const session = (await sessionResponse.json().catch(() => null)) as {
        user?: { email?: string };
      } | null;
      if (!session?.user) {
        window.location.assign("/sign-in");
        return;
      }
      setEmail(session.user.email ?? "");
      const [response, fontsResponse, iconsResponse] = await Promise.all([
        fetch("/api/v1/brand", { credentials: "same-origin" }),
        fetch("/api/v1/brand/fonts", { credentials: "same-origin" }),
        fetch("/api/v1/brand/icons", { credentials: "same-origin" }),
      ]);
      if (response.status === 401) {
        window.location.assign("/sign-in");
        return;
      }
      if (!response.ok) {
        setError("You do not have access to edit brand tokens.");
        return;
      }
      const data = (await response.json()) as {
        revisions: BrandRevision[];
        latest: BrandRevision | null;
        published: BrandRevision | null;
      };
      setRevisions(data.revisions);
      setLatest(data.latest);
      setPublished(data.published);
      if (fontsResponse.ok) {
        const fontData = (await fontsResponse.json()) as { fonts: BrandFontFace[] };
        setFonts(fontData.fonts);
      }
      if (iconsResponse.ok) {
        const iconData = (await iconsResponse.json()) as { icons: BrandIcon[] };
        setIcons(iconData.icons);
      }
      setSelectedId((current) => {
        if (current && data.revisions.some((revision) => revision.id === current)) {
          void loadPreview(current);
          return current;
        }
        const next = data.latest?.id ?? data.revisions[data.revisions.length - 1]?.id ?? "";
        if (next) void loadPreview(next);
        return next;
      });
    } catch {
      setError("Brand revisions could not be loaded. Check the connection and reload.");
    } finally {
      setLoading(false);
    }
  }, [loadPreview]);

  useEffect(() => {
    void load();
  }, [load]);

  async function createRevision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    const tokens: Record<string, unknown> = {
      "color.accent": { type: "color", value: form.accent.trim() },
      "color.background": { type: "color", value: form.background.trim() },
      "color.text": { type: "color", value: form.text.trim() },
      "color.onAccent": { type: "color", value: form.onAccent.trim() },
      "font.body": { type: "font", value: form.bodyFont.trim() },
      "font.heading": { type: "font", value: form.headingFont.trim() },
      "button.background": form.buttonBackground.trim()
        ? { type: "color", value: form.buttonBackground.trim() }
        : { type: "alias", ref: "color.accent" },
      "button.textColor": form.buttonTextColor.trim()
        ? { type: "color", value: form.buttonTextColor.trim() }
        : { type: "alias", ref: "color.onAccent" },
    };
    try {
      const response = await fetch("/api/v1/brand/revisions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          parent: form.parent || null,
          tokens,
          logo: form.logo.trim() || null,
        }),
      });
      if (!response.ok) {
        setError(await responseError(response, "Brand revision could not be created."));
        return;
      }
      const created = (await response.json()) as { revisionId: string; issues: BrandIssue[] };
      setMessage(
        created.issues.length > 0
          ? `Revision created with ${created.issues.length} issue(s) to review before release.`
          : "Brand revision created with no issues.",
      );
      setSelectedId(created.revisionId);
      await load();
      await loadPreview(created.revisionId);
    } catch {
      setError("Brand revision could not be created. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function publishRevision(revisionId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/brand/revisions/${encodeURIComponent(revisionId)}/publish`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: "{}",
        },
      );
      if (!response.ok) {
        setError(await responseError(response, "Brand revision could not be published."));
        return;
      }
      setMessage(`Revision ${revisionId.slice(0, 8)} published.`);
      await load();
      await loadPreview(revisionId);
    } catch {
      setError("Brand revision could not be published. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function registerFont(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/v1/brand/fonts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          family: fontForm.family.trim(),
          weight: Number(fontForm.weight),
          assetVersionId: fontForm.assetVersionId.trim(),
          rightsRef: fontForm.rightsRef.trim(),
          reviewed: fontForm.reviewed,
        }),
      });
      if (!response.ok) {
        setError(await responseError(response, "Font face could not be registered."));
        return;
      }
      setMessage("Font face registered.");
      setFontForm({
        family: "",
        weight: "400",
        assetVersionId: "",
        rightsRef: "",
        reviewed: false,
      });
      await load();
    } catch {
      setError("Font face could not be registered.");
    } finally {
      setBusy(false);
    }
  }

  async function updateFont(fontId: string, body: { reviewed?: boolean; rightsRef?: string }) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/brand/fonts/${encodeURIComponent(fontId)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        setError(await responseError(response, "Font face could not be updated."));
        return;
      }
      setMessage("Font face updated.");
      await load();
    } catch {
      setError("Font face could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteFont(fontId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/brand/fonts/${encodeURIComponent(fontId)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!response.ok) {
        setError(await responseError(response, "Font face could not be deleted."));
        return;
      }
      setMessage("Font face deleted.");
      await load();
    } catch {
      setError("Font face could not be deleted.");
    } finally {
      setBusy(false);
    }
  }

  async function upsertIcon(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        `/api/v1/brand/icons/${encodeURIComponent(iconForm.key.trim())}`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ assetVersionId: iconForm.assetVersionId.trim() }),
        },
      );
      if (!response.ok) {
        setError(await responseError(response, "Icon could not be registered."));
        return;
      }
      setMessage("Icon registered.");
      setIconForm({ key: "", assetVersionId: "" });
      await load();
    } catch {
      setError("Icon could not be registered.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteIcon(key: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`/api/v1/brand/icons/${encodeURIComponent(key)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!response.ok) {
        setError(await responseError(response, "Icon could not be deleted."));
        return;
      }
      setMessage("Icon removed from published brand.");
      await load();
    } catch {
      setError("Icon could not be deleted.");
    } finally {
      setBusy(false);
    }
  }

  function loadParentDefaults(parentId: string) {
    setForm((current) => ({ ...current, parent: parentId }));
    const parent = revisions.find((revision) => revision.id === parentId);
    if (!parent) return;
    setForm((current) => ({
      ...current,
      parent: parentId,
      accent: tokenColor(parent.tokens, "color.accent", current.accent),
      background: tokenColor(parent.tokens, "color.background", current.background),
      text: tokenColor(parent.tokens, "color.text", current.text),
      onAccent: tokenColor(parent.tokens, "color.onAccent", current.onAccent),
      buttonBackground: tokenColor(parent.tokens, "button.background", ""),
      buttonTextColor: tokenColor(parent.tokens, "button.textColor", ""),
      bodyFont:
        (parent.tokens["font.body"] as { value?: string } | undefined)?.value ?? current.bodyFont,
      headingFont:
        (parent.tokens["font.heading"] as { value?: string } | undefined)?.value ??
        current.headingFont,
      logo: parent.logoVersionId ?? "",
    }));
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl space-y-6">
        <PageHeader
          title="Brand management"
          description="Published brand tokens, approved font families, weights, icons and license status."
        />
        <Card>
          <CardContent className="p-5">
            <p role="status" className="my-0 text-sm text-muted-foreground">
              Loading brand revisions, approved font families, weights, icons and license status…
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        title="Brand management"
        description={
          <>
            Signed in as <strong>{email}</strong>. Create and publish revisions, approve font
            families and icons, and review contrast issues before release.
          </>
        }
        actions={
          <>
            <LinkButton href="/account" variant="outline">
              Back to account
            </LinkButton>
            <LinkButton href="/brand" variant="outline">
              Public brand preview
            </LinkButton>
          </>
        }
      />

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>Brand action failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {message ? (
        <StatusMessage tone="success" title="Brand updated">
          {message}
        </StatusMessage>
      ) : null}

      <section aria-labelledby="revisions-heading">
        <Card>
          <CardHeader>
            <CardTitle id="revisions-heading">Brand revisions</CardTitle>
            <CardDescription>
              Latest: {latest?.id ?? "none"} · Published: {published?.id ?? "none"}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {revisions.length === 0 ? (
              <p className="my-0 text-sm text-muted-foreground">No brand revisions yet.</p>
            ) : (
              <ul className="m-0 grid list-none gap-3 p-0">
                {revisions.map((revision) => (
                  <li
                    key={revision.id}
                    className="rounded-lg border border-border bg-background/40 p-4"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="font-mono text-sm">{revision.id}</strong>
                      <Badge
                        variant={
                          revision.state === "published"
                            ? "success"
                            : revision.state === "draft"
                              ? "warning"
                              : "default"
                        }
                      >
                        {revision.state}
                      </Badge>
                      <span className="text-sm text-muted-foreground">
                        parent: {revision.parentId ?? "none"} · issues: {revision.issues.length}
                      </span>
                    </div>
                    <p className="my-1 text-sm text-muted-foreground">
                      Accent: {String(revision.resolvedTokens["color.accent"] ?? "unset")} · Button:{" "}
                      {revision.components.button.background} / {revision.components.button.color}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setSelectedId(revision.id);
                          void loadPreview(revision.id);
                        }}
                      >
                        Preview revision
                      </Button>
                      {revision.state !== "published" ? (
                        <Button
                          type="button"
                          disabled={busy}
                          onClick={() => void publishRevision(revision.id)}
                        >
                          Publish revision
                        </Button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <div className="border-t border-border pt-5">
              <h3 className="m-0 text-base font-semibold">Create a brand revision</h3>
              <form className="m-0 mt-3 grid gap-4" onSubmit={createRevision} aria-busy={busy}>
                <Field
                  label="Parent revision (inherits omitted tokens)"
                  htmlFor="brand-parent"
                  className="sm:max-w-md"
                >
                  <NativeSelect
                    id="brand-parent"
                    value={form.parent}
                    onChange={(event) => loadParentDefaults(event.target.value)}
                  >
                    <option value="">New root revision</option>
                    {revisions.map((revision) => (
                      <option key={revision.id} value={revision.id}>
                        {revision.id} ({revision.state})
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label="Accent color"
                    htmlFor="brand-accent"
                    required
                    hint="Hex color such as #2563eb."
                  >
                    <Input
                      id="brand-accent"
                      type="text"
                      value={form.accent}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, accent: event.target.value }))
                      }
                      required
                    />
                  </Field>
                  <Field
                    label="Background color"
                    htmlFor="brand-background"
                    required
                    hint="Hex color such as #ffffff."
                  >
                    <Input
                      id="brand-background"
                      type="text"
                      value={form.background}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, background: event.target.value }))
                      }
                      required
                    />
                  </Field>
                  <Field label="Body text color" htmlFor="brand-text" required>
                    <Input
                      id="brand-text"
                      type="text"
                      value={form.text}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, text: event.target.value }))
                      }
                      required
                    />
                  </Field>
                  <Field label="On-accent text color" htmlFor="brand-on-accent" required>
                    <Input
                      id="brand-on-accent"
                      type="text"
                      value={form.onAccent}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, onAccent: event.target.value }))
                      }
                      required
                    />
                  </Field>
                  <Field
                    label="Explicit button background override (optional)"
                    htmlFor="brand-button-bg"
                  >
                    <Input
                      id="brand-button-bg"
                      type="text"
                      value={form.buttonBackground}
                      placeholder="empty inherits color.accent"
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          buttonBackground: event.target.value,
                        }))
                      }
                    />
                  </Field>
                  <Field
                    label="Explicit button text override (optional)"
                    htmlFor="brand-button-text"
                  >
                    <Input
                      id="brand-button-text"
                      type="text"
                      value={form.buttonTextColor}
                      placeholder="empty inherits color.onAccent"
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          buttonTextColor: event.target.value,
                        }))
                      }
                    />
                  </Field>
                  <Field
                    label="Body font family"
                    htmlFor="brand-body-font"
                    required
                    hint="Use a registered font family or a generic fallback."
                  >
                    <Input
                      id="brand-body-font"
                      type="text"
                      value={form.bodyFont}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, bodyFont: event.target.value }))
                      }
                      required
                    />
                  </Field>
                  <Field label="Heading font family" htmlFor="brand-heading-font" required>
                    <Input
                      id="brand-heading-font"
                      type="text"
                      value={form.headingFont}
                      onChange={(event) =>
                        setForm((current) => ({ ...current, headingFont: event.target.value }))
                      }
                      required
                    />
                  </Field>
                </div>
                <Field label="Logo asset version id (optional)" htmlFor="brand-logo">
                  <Input
                    id="brand-logo"
                    type="text"
                    value={form.logo}
                    onChange={(event) =>
                      setForm((current) => ({ ...current, logo: event.target.value }))
                    }
                  />
                </Field>
                <div>
                  <Button type="submit" disabled={busy}>
                    {busy ? "Creating…" : "Create revision"}
                  </Button>
                </div>
              </form>
            </div>
          </CardContent>
        </Card>
      </section>

      <section aria-labelledby="fonts-heading">
        <Card>
          <CardHeader>
            <CardTitle id="fonts-heading">Approved font families and icons</CardTitle>
            <CardDescription>
              Font files are ready public WOFF2/WOFF/TTF assets. Only reviewed fonts with a
              non-empty rights reference are available; disabled or unlicensed fonts block brand
              publication.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="space-y-3">
              <h3 className="m-0 text-base font-semibold">Font faces</h3>
              {fonts.length === 0 ? (
                <p className="my-0 text-sm text-muted-foreground">No font faces registered yet.</p>
              ) : (
                <ul className="m-0 grid list-none gap-2 p-0">
                  {fonts.map((font) => (
                    <li
                      key={font.id}
                      className="rounded-lg border border-border bg-background/40 p-3 text-sm"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <strong>{font.family}</strong>
                        <Badge>weight {font.weight}</Badge>
                        <Badge variant={font.reviewed ? "success" : "warning"}>
                          {font.reviewed ? "reviewed" : "pending"}
                        </Badge>
                        <Badge variant={font.rightsRef.trim().length > 0 ? "info" : "danger"}>
                          {font.rightsRef.trim().length > 0
                            ? `license ${font.rightsRef}`
                            : "no rights reference"}
                        </Badge>
                        <Badge variant={font.available ? "success" : "danger"}>
                          {font.available ? "available" : "unavailable"}
                        </Badge>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <LinkButton
                          href={`/api/v1/brand/fonts/${encodeURIComponent(font.id)}/content`}
                          variant="outline"
                          size="sm"
                          className="min-h-11 sm:min-h-9"
                        >
                          Font file
                        </LinkButton>
                        <Button
                          type="button"
                          size="sm"
                          className="min-h-11 sm:min-h-9"
                          disabled={busy}
                          onClick={() =>
                            void updateFont(font.id, {
                              reviewed: !font.reviewed,
                              ...(font.rightsRef.trim().length === 0 && !font.reviewed
                                ? { rightsRef: "license-approved" }
                                : {}),
                            })
                          }
                        >
                          {font.reviewed ? "Disable review" : "Approve with license"}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-11 sm:min-h-9"
                          disabled={busy || font.rightsRef.length === 0}
                          onClick={() => void updateFont(font.id, { rightsRef: "" })}
                        >
                          Revoke license
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-11 sm:min-h-9"
                          disabled={busy}
                          onClick={() => void deleteFont(font.id)}
                        >
                          Delete font
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              <form
                className="m-0 grid gap-4 rounded-lg border border-border bg-background/40 p-4"
                onSubmit={registerFont}
              >
                <h4 className="my-0 text-sm font-semibold">Register a font face</h4>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Font family" htmlFor="brand-font-family">
                    <Input
                      id="brand-font-family"
                      value={fontForm.family}
                      onChange={(event) => setFontForm({ ...fontForm, family: event.target.value })}
                      placeholder="Cafe Display"
                    />
                  </Field>
                  <Field label="Weight" htmlFor="brand-font-weight">
                    <Input
                      id="brand-font-weight"
                      value={fontForm.weight}
                      onChange={(event) => setFontForm({ ...fontForm, weight: event.target.value })}
                    />
                  </Field>
                  <Field
                    label="Ready font asset version ID"
                    htmlFor="brand-font-asset"
                    className="sm:col-span-2"
                  >
                    <Input
                      id="brand-font-asset"
                      value={fontForm.assetVersionId}
                      onChange={(event) =>
                        setFontForm({ ...fontForm, assetVersionId: event.target.value })
                      }
                    />
                  </Field>
                  <Field label="Rights reference" htmlFor="brand-font-rights">
                    <Input
                      id="brand-font-rights"
                      value={fontForm.rightsRef}
                      onChange={(event) =>
                        setFontForm({ ...fontForm, rightsRef: event.target.value })
                      }
                      placeholder="license-2026-web"
                    />
                  </Field>
                  <label
                    htmlFor="brand-font-reviewed"
                    className="flex min-h-11 items-center gap-2 self-end text-sm font-medium"
                  >
                    <Checkbox
                      id="brand-font-reviewed"
                      checked={fontForm.reviewed}
                      onChange={(event) =>
                        setFontForm({ ...fontForm, reviewed: event.target.checked })
                      }
                    />
                    Reviewed
                  </label>
                </div>
                <div>
                  <Button
                    type="submit"
                    disabled={
                      busy ||
                      fontForm.family.trim().length === 0 ||
                      fontForm.assetVersionId.trim().length === 0
                    }
                  >
                    Register font face
                  </Button>
                </div>
              </form>
            </div>

            <div className="space-y-3 border-t border-border pt-5">
              <h3 className="m-0 text-base font-semibold">Icons</h3>
              {icons.length === 0 ? (
                <p className="my-0 text-sm text-muted-foreground">No icons registered yet.</p>
              ) : (
                <ul className="m-0 grid list-none gap-2 p-0">
                  {icons.map((icon) => (
                    <li
                      key={icon.key}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background/40 p-3 text-sm"
                    >
                      <span>
                        <strong>{icon.key}</strong> · {icon.title || "untitled"} ·{" "}
                        {icon.contentType} · {icon.width ?? "?"}×{icon.height ?? "?"}
                      </span>
                      <span className="flex flex-wrap gap-2">
                        <LinkButton
                          href={`/api/v1/brand/icons/${encodeURIComponent(icon.key)}/content`}
                          variant="outline"
                          size="sm"
                          className="min-h-11 sm:min-h-9"
                        >
                          Icon file
                        </LinkButton>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-11 sm:min-h-9"
                          disabled={busy}
                          onClick={() => void deleteIcon(icon.key)}
                        >
                          Remove icon
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <form
                className="m-0 grid gap-4 rounded-lg border border-border bg-background/40 p-4"
                onSubmit={upsertIcon}
              >
                <h4 className="my-0 text-sm font-semibold">Register an icon</h4>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Icon key" htmlFor="brand-icon-key">
                    <Input
                      id="brand-icon-key"
                      value={iconForm.key}
                      onChange={(event) => setIconForm({ ...iconForm, key: event.target.value })}
                      placeholder="coffee"
                    />
                  </Field>
                  <Field label="Ready image asset version ID" htmlFor="brand-icon-asset">
                    <Input
                      id="brand-icon-asset"
                      value={iconForm.assetVersionId}
                      onChange={(event) =>
                        setIconForm({ ...iconForm, assetVersionId: event.target.value })
                      }
                    />
                  </Field>
                </div>
                <div>
                  <Button
                    type="submit"
                    disabled={
                      busy ||
                      iconForm.key.trim().length === 0 ||
                      iconForm.assetVersionId.trim().length === 0
                    }
                  >
                    Register icon
                  </Button>
                </div>
              </form>
            </div>
          </CardContent>
        </Card>
      </section>

      {preview ? (
        <section aria-labelledby="brand-preview-heading" className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle id="brand-preview-heading">
                Preview of revision {preview.revision.id} ({preview.revision.state})
              </CardTitle>
              <CardDescription>
                Review contrast findings and resolved tokens before publishing this revision.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {preview.revision.issues.length > 0 ? (
                <Alert variant="warning" role="alert">
                  <AlertTitle>Issues to review before release</AlertTitle>
                  <AlertDescription>
                    <ul className="my-1 grid list-disc gap-1 pl-5">
                      {preview.revision.issues.map((issue) => (
                        <li key={`${issue.code}-${issue.token}-${issue.relatedToken ?? ""}`}>
                          <strong>{issue.severity}</strong> {issue.code}: {issue.message} Source:{" "}
                          {issue.source.map((token) => (
                            <a
                              key={token}
                              href={`#token-${token}`}
                              className="inline-flex min-h-11 items-center underline underline-offset-4"
                            >
                              {token}{" "}
                            </a>
                          ))}
                          {issue.fallback ? <> · fallback: {issue.fallback}</> : null}
                          {issue.ratio !== null ? <> · ratio: {issue.ratio}:1</> : null}
                        </li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              ) : (
                <p className="my-0 text-sm text-muted-foreground">
                  No contrast or font issues for this revision.
                </p>
              )}

              <div
                className="rounded-lg border border-border p-4"
                style={{
                  background: preview.revision.components.body.background,
                  color: preview.revision.components.body.color,
                  fontFamily: preview.revision.components.body.font ?? undefined,
                }}
              >
                {preview.logo ? (
                  <img
                    src={`/api/v1/assets/${encodeURIComponent(preview.logo.assetId)}/variants/${encodeURIComponent(preview.logo.recipe)}/content?versionId=${encodeURIComponent(preview.logo.versionId)}`}
                    alt={preview.logo.alt || preview.logo.title}
                    width={160}
                  />
                ) : (
                  <p>No logo selected.</p>
                )}
                <h3
                  style={{
                    color: preview.revision.components.heading.color,
                    fontFamily: preview.revision.components.heading.font ?? undefined,
                  }}
                >
                  Heading in context
                </h3>
                <p>
                  Body text preview with resolved brand tokens. Accent:{" "}
                  {String(preview.revision.resolvedTokens["color.accent"] ?? "unset")} · Heading
                  font: {preview.revision.components.heading.font ?? "default"}
                </p>
                <span
                  className="inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-medium"
                  style={{
                    background: preview.revision.components.button.background,
                    color: preview.revision.components.button.color,
                  }}
                >
                  Primary action
                </span>
              </div>
              <p className="my-0 text-sm">
                Available fonts:{" "}
                {preview.fonts.length > 0
                  ? preview.fonts.map((font) => `${font.family} ${font.weight}`).join(", ")
                  : "none registered"}
              </p>
              <p className="my-0 text-sm">
                Published icons:{" "}
                {preview.icons.length > 0
                  ? preview.icons.map((icon) => (
                      <span key={icon.key} className="mr-2 inline-flex items-center gap-1">
                        <img
                          src={`/api/v1/public/brand/icons/${encodeURIComponent(icon.key)}/content`}
                          alt={icon.alt || icon.title}
                          width={24}
                          height={24}
                        />
                        {icon.key}
                      </span>
                    ))
                  : "none registered"}
              </p>

              <h3 className="m-0 text-base font-semibold">Resolved tokens</h3>
              <ul className="m-0 grid list-none gap-1 rounded-lg border border-border bg-background/40 p-3 font-mono text-xs">
                {Object.entries(preview.revision.resolvedTokens).map(([key, value]) => (
                  <li key={key} id={`token-${key}`}>
                    {key}: {typeof value === "string" ? value : JSON.stringify(value)}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </section>
      ) : null}
    </div>
  );
}
