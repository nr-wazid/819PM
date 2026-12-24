export type PresetFunctionalPathKind = "public" | "admin" | "portal";

export interface PresetFunctionalPathDefinition {
  readonly key: string;
  readonly module: string;
  readonly label: string;
  readonly path: string;
  readonly kind: PresetFunctionalPathKind;
}

export const PRESET_FUNCTIONAL_PATHS: readonly PresetFunctionalPathDefinition[] = Object.freeze([
  Object.freeze({
    key: "catalog.menu",
    module: "catalog",
    label: "Menu and service catalog",
    path: "/catalog",
    kind: "public",
  }),
  Object.freeze({
    key: "catalog.admin",
    module: "catalog",
    label: "Catalog management",
    path: "/admin/catalog",
    kind: "admin",
  }),
  Object.freeze({
    key: "appointments.book",
    module: "appointments",
    label: "Online booking",
    path: "/book",
    kind: "public",
  }),
  Object.freeze({
    key: "appointments.admin",
    module: "appointments",
    label: "Appointment calendar",
    path: "/admin/bookings",
    kind: "admin",
  }),
  Object.freeze({
    key: "forms.public",
    module: "forms",
    label: "Public enquiry forms",
    path: "/forms/:key",
    kind: "public",
  }),
  Object.freeze({
    key: "forms.admin",
    module: "forms",
    label: "Forms and submissions",
    path: "/admin/forms",
    kind: "admin",
  }),
  Object.freeze({
    key: "documents.portal",
    module: "documents",
    label: "Client document portal",
    path: "/portal/documents",
    kind: "portal",
  }),
  Object.freeze({
    key: "documents.admin",
    module: "documents",
    label: "Document checklists",
    path: "/admin/documents",
    kind: "admin",
  }),
  Object.freeze({
    key: "website.editor",
    module: "website",
    label: "Website editor",
    path: "/admin/studio",
    kind: "admin",
  }),
  Object.freeze({
    key: "website.releases",
    module: "website",
    label: "Website releases",
    path: "/admin/site",
    kind: "admin",
  }),
]);

export function selectAdvertisedPresetPaths(
  declaredKeys: readonly string[],
  installedModules: Iterable<string>,
): readonly PresetFunctionalPathDefinition[] {
  const byKey = new Map(PRESET_FUNCTIONAL_PATHS.map((entry) => [entry.key, entry]));
  const installed = new Set(installedModules);
  const seen = new Set<string>();
  const result: PresetFunctionalPathDefinition[] = [];
  for (const key of declaredKeys) {
    if (seen.has(key)) continue;
    const definition = byKey.get(key);
    if (!definition) continue;
    if (!installed.has(definition.module)) continue;
    seen.add(key);
    result.push({ ...definition });
  }
  return result;
}

export function canonicalPresetValue(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalPresetValue).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalPresetValue(entry)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export interface PresetTemplateComparable {
  readonly content: unknown;
  readonly requires: unknown;
  readonly rights: string;
}

export function samePresetTemplateDefinition(
  definition: PresetTemplateComparable,
  candidate: PresetTemplateComparable,
): boolean {
  return (
    canonicalPresetValue({
      content: definition.content,
      requires: definition.requires,
      rights: definition.rights,
    }) ===
    canonicalPresetValue({
      content: candidate.content,
      requires: candidate.requires,
      rights: candidate.rights,
    })
  );
}

function presetFieldSignature(raw: object): Record<string, unknown> {
  const field = raw as Record<string, unknown>;
  const type = String(field.type);
  const key = String(field.key);
  const signature: Record<string, unknown> = {
    key,
    label: typeof field.label === "string" ? field.label : key,
    type,
    required: field.required === true,
    unique: field.unique === true,
  };
  if (type === "select") {
    signature.options = Array.isArray(field.options) ? field.options.map(String) : [];
  }
  if (type === "repeater") {
    const subfields = Array.isArray(field.subfields) ? field.subfields : [];
    signature.subfields = subfields.map((entry) => {
      const subfield = entry as Record<string, unknown>;
      const subType = String(subfield.type);
      const subKey = String(subfield.key);
      return {
        key: subKey,
        label: typeof subfield.label === "string" ? subfield.label : subKey,
        type: subType,
        required: subfield.required === true,
        ...(subType === "select"
          ? { options: Array.isArray(subfield.options) ? subfield.options.map(String) : [] }
          : {}),
        ...(subType === "number" && typeof subfield.min === "number" ? { min: subfield.min } : {}),
        ...(subType === "number" && typeof subfield.max === "number" ? { max: subfield.max } : {}),
      };
    });
  }
  if (
    type === "relation" &&
    typeof field.targetCollection === "string" &&
    field.targetCollection.length > 0
  ) {
    signature.targetCollection = field.targetCollection;
  }
  if (type === "relation" && typeof field.multiple === "boolean") {
    signature.multiple = field.multiple;
  }
  if (type === "computed" && typeof field.formula === "string" && field.formula.length > 0) {
    signature.formula = field.formula;
  }
  if (typeof field.readAbility === "string" && field.readAbility.length > 0) {
    signature.readAbility = field.readAbility;
  }
  if (typeof field.writeAbility === "string" && field.writeAbility.length > 0) {
    signature.writeAbility = field.writeAbility;
  }
  if (type === "number" && typeof field.min === "number") signature.min = field.min;
  if (type === "number" && typeof field.max === "number") signature.max = field.max;
  return signature;
}

export function samePresetCollectionFields(
  definitionFields: readonly object[],
  currentFields: readonly object[],
): boolean {
  return (
    canonicalPresetValue(definitionFields.map(presetFieldSignature)) ===
    canonicalPresetValue(currentFields.map(presetFieldSignature))
  );
}

export function samePresetPageDefinition(
  definition: { readonly title: string; readonly templateKeys: readonly string[] },
  candidate: { readonly title: string; readonly templateKeys: readonly string[] },
): boolean {
  return (
    definition.title === candidate.title &&
    canonicalPresetValue(definition.templateKeys) === canonicalPresetValue(candidate.templateKeys)
  );
}

export interface BuiltInPresetCollection {
  readonly key: string;
  readonly fields: readonly Readonly<Record<string, unknown>>[];
}

export interface BuiltInPresetTemplate {
  readonly key: string;
  readonly title: string;
  readonly purpose: string;
  readonly industry: string;
  readonly rights: string;
  readonly content: {
    readonly schemaVersion: number;
    readonly node: Readonly<Record<string, unknown>>;
  };
  readonly requires: {
    readonly schemaVersion: number;
    readonly components: readonly string[];
    readonly collections?: readonly string[];
  };
}

export interface BuiltInPresetPage {
  readonly pageKey: string;
  readonly title: string;
  readonly templateKeys: readonly string[];
}

export interface BuiltInPresetConfiguration {
  readonly key: string;
  readonly number: number;
  readonly title: string;
  readonly description: string;
  readonly modules: {
    readonly required: readonly string[];
    readonly setupQuestions: readonly { readonly key: string; readonly question: string }[];
  };
  readonly vocabulary: Readonly<Record<string, string | null>>;
  readonly templates: readonly BuiltInPresetTemplate[];
  readonly pages: readonly BuiltInPresetPage[];
  readonly defaults: {
    readonly booking: { readonly enabled: boolean; readonly hidden: boolean };
    readonly vocabulary: Readonly<Record<string, string | null>>;
    readonly collections: readonly BuiltInPresetCollection[];
    readonly paths: readonly string[];
  };
  readonly createdAt: number;
}

function textField(
  key: string,
  label: string,
  required: boolean,
): Readonly<Record<string, unknown>> {
  return { key, label, type: "text", required, unique: false };
}

function sectionTemplate(input: {
  readonly key: string;
  readonly title: string;
  readonly purpose: string;
  readonly industry: string;
  readonly sectionTitle: string;
  readonly subtitle: string;
  readonly heading: string;
  readonly body: string;
  readonly button?: { readonly label: string; readonly href: string };
  readonly collections?: readonly string[];
}): BuiltInPresetTemplate {
  const components = ["section", "heading", "text"];
  const children: Record<string, unknown>[] = [
    {
      id: `${input.key}-heading`,
      type: "heading",
      props: { title: input.heading, level: 2 },
      children: [],
    },
    {
      id: `${input.key}-text`,
      type: "text",
      props: { text: input.body },
      children: [],
    },
  ];
  if (input.button) {
    components.push("button");
    children.push({
      id: `${input.key}-button`,
      type: "button",
      props: { label: input.button.label, href: input.button.href },
      children: [],
    });
  }
  return {
    key: input.key,
    title: input.title,
    purpose: input.purpose,
    industry: input.industry,
    rights: "owned",
    content: {
      schemaVersion: 1,
      node: {
        id: `${input.key}-section`,
        type: "section",
        props: { title: input.sectionTitle, subtitle: input.subtitle },
        children,
      },
    },
    requires: {
      schemaVersion: 1,
      components,
      ...(input.collections && input.collections.length > 0
        ? { collections: [...input.collections] }
        : {}),
    },
  };
}

const BASE_MODULES = ["core", "identity", "authorization", "security", "website"] as const;

const DENTAL_CONFIGURATION: BuiltInPresetConfiguration = {
  key: "dental",
  number: 1,
  title: "Dental practice",
  description:
    "Patient-first dental practice website with a treatment menu, appointment requests and enquiry forms.",
  modules: {
    required: [...BASE_MODULES, "catalog", "appointments", "forms"],
    setupQuestions: [
      { key: "treatments", question: "Which treatments should appear first on the website?" },
      {
        key: "appointment_types",
        question: "What appointment types or visit lengths should be offered?",
      },
      {
        key: "practice_locations",
        question: "Which practice locations and opening hours should be published?",
      },
    ],
  },
  vocabulary: {
    headline: "Gentle dental care for every stage",
    intro:
      "Clear treatment information, appointment requests and practical preparation for your visit.",
    servicesHeading: "Treatments",
    primaryAction: "View treatments",
    bookingAction: "Book an appointment",
  },
  templates: [
    sectionTemplate({
      key: "dental-hero",
      title: "Dental practice hero",
      purpose: "hero",
      industry: "dental",
      sectionTitle: "Gentle dental care for every stage",
      subtitle:
        "Clear treatment information, appointment requests and practical preparation for your visit.",
      heading: "Care that fits your day",
      body: "Preventive check-ups, hygiene visits, restorative treatment and clear next steps.",
      button: { label: "View treatments", href: "/treatments" },
      collections: ["dental-treatments"],
    }),
    sectionTemplate({
      key: "dental-treatments",
      title: "Dental treatment list",
      purpose: "services",
      industry: "dental",
      sectionTitle: "Treatments we provide",
      subtitle: "Explore routine and restorative care offered by the practice.",
      heading: "Routine and restorative care",
      body: "Check-ups · Hygiene visits · Fillings · Crowns · Emergency appointments",
      collections: ["dental-treatments"],
    }),
  ],
  pages: [
    {
      pageKey: "dental-home",
      title: "Dental home",
      templateKeys: ["dental-hero", "dental-treatments"],
    },
    { pageKey: "dental-treatments", title: "Treatments", templateKeys: ["dental-treatments"] },
  ],
  defaults: {
    booking: { enabled: true, hidden: false },
    vocabulary: {
      headline: "Gentle dental care for every stage",
      intro:
        "Clear treatment information, appointment requests and practical preparation for your visit.",
      servicesHeading: "Treatments",
      primaryAction: "View treatments",
      bookingAction: "Book an appointment",
    },
    collections: [
      {
        key: "dental-treatments",
        fields: [
          textField("treatment", "Treatment", true),
          textField("description", "Description", false),
          textField("price", "Price", false),
        ],
      },
    ],
    paths: [
      "catalog.menu",
      "catalog.admin",
      "appointments.book",
      "appointments.admin",
      "forms.public",
      "forms.admin",
    ],
  },
  createdAt: 0,
};

const CLINIC_CONFIGURATION: BuiltInPresetConfiguration = {
  key: "clinic",
  number: 1,
  title: "Clinic",
  description:
    "Appointment-led clinic website with clinic services, booking requests and intake planning.",
  modules: {
    required: [...BASE_MODULES, "catalog", "appointments", "forms"],
    setupQuestions: [
      {
        key: "clinic_services",
        question: "Which clinic services and preparation notes should be listed?",
      },
      {
        key: "appointment_types",
        question: "What appointment types and locations should be offered?",
      },
      {
        key: "intake_questions",
        question: "Which intake questions should the enquiry form ask?",
      },
    ],
  },
  vocabulary: {
    headline: "Neighbourhood clinic appointments and care",
    intro:
      "Find clinic services, request a suitable time and share intake details before your visit.",
    servicesHeading: "Clinic services",
    primaryAction: "View services",
    bookingAction: "Request appointment",
  },
  templates: [
    sectionTemplate({
      key: "clinic-hero",
      title: "Clinic hero",
      purpose: "hero",
      industry: "clinic",
      sectionTitle: "Neighbourhood clinic appointments and care",
      subtitle:
        "Find clinic services, request a suitable time and share intake details before your visit.",
      heading: "Care close to home",
      body: "General consultations, health checks, vaccinations and follow-up reviews.",
      button: { label: "View services", href: "/services" },
      collections: ["clinic-services"],
    }),
    sectionTemplate({
      key: "clinic-services",
      title: "Clinic service list",
      purpose: "services",
      industry: "clinic",
      sectionTitle: "Clinic services",
      subtitle: "Review services, preparation notes and location details before booking.",
      heading: "Services and preparation",
      body: "General consultations · Health checks · Vaccinations · Follow-up reviews",
      collections: ["clinic-services"],
    }),
  ],
  pages: [
    {
      pageKey: "clinic-home",
      title: "Clinic home",
      templateKeys: ["clinic-hero", "clinic-services"],
    },
    { pageKey: "clinic-services", title: "Clinic services", templateKeys: ["clinic-services"] },
  ],
  defaults: {
    booking: { enabled: true, hidden: false },
    vocabulary: {
      headline: "Neighbourhood clinic appointments and care",
      intro:
        "Find clinic services, request a suitable time and share intake details before your visit.",
      servicesHeading: "Clinic services",
      primaryAction: "View services",
      bookingAction: "Request appointment",
    },
    collections: [
      {
        key: "clinic-services",
        fields: [
          textField("service", "Service", true),
          textField("description", "Description", false),
          textField("preparation", "Preparation", false),
        ],
      },
    ],
    paths: [
      "catalog.menu",
      "catalog.admin",
      "appointments.book",
      "appointments.admin",
      "forms.public",
      "forms.admin",
    ],
  },
  createdAt: 0,
};

const CAFE_CONFIGURATION: BuiltInPresetConfiguration = {
  key: "cafe",
  number: 1,
  title: "Café",
  description: "Menu-oriented café website with booking initially hidden.",
  modules: {
    required: [...BASE_MODULES],
    setupQuestions: [
      {
        key: "menu_focus",
        question: "What menu items or specials should the café highlight first?",
      },
      { key: "service_style", question: "Is ordering at the counter or table service?" },
    ],
  },
  vocabulary: {
    headline: "Fresh coffee and seasonal menus",
    menuHeading: "Today's menu",
    menuIntro: "Browse espresso, pour-over, pastries and seasonal specials.",
    primaryAction: "View menu",
    bookingAction: null,
  },
  templates: [
    sectionTemplate({
      key: "cafe-menu-hero",
      title: "Café menu hero",
      purpose: "hero",
      industry: "cafe",
      sectionTitle: "Fresh coffee and seasonal menus",
      subtitle: "Browse today's menu of espresso, pour-over, pastries and seasonal specials.",
      heading: "Today's menu",
      body: "Espresso, flat white, cold brew, pastries and seasonal favourites.",
      button: { label: "View menu", href: "/menu" },
      collections: ["menu"],
    }),
    sectionTemplate({
      key: "cafe-menu-list",
      title: "Café menu list",
      purpose: "menu",
      industry: "cafe",
      sectionTitle: "Menu highlights",
      subtitle: "Seasonal menu updated by the café team.",
      heading: "Coffee and kitchen",
      body: "Flat white · Cold brew · Croissant · Seasonal tart",
      collections: ["menu"],
    }),
  ],
  pages: [
    {
      pageKey: "home",
      title: "Café home",
      templateKeys: ["cafe-menu-hero", "cafe-menu-list"],
    },
    { pageKey: "menu", title: "Menu", templateKeys: ["cafe-menu-list"] },
  ],
  defaults: {
    booking: { enabled: false, hidden: true },
    vocabulary: {
      headline: "Fresh coffee and seasonal menus",
      menuHeading: "Today's menu",
      menuIntro: "Browse espresso, pour-over, pastries and seasonal specials.",
      primaryAction: "View menu",
      bookingAction: null,
    },
    collections: [
      {
        key: "menu",
        fields: [
          textField("item", "Menu item", true),
          textField("description", "Description", false),
          textField("price", "Price", false),
        ],
      },
    ],
    paths: ["catalog.menu", "catalog.admin", "website.editor", "website.releases"],
  },
  createdAt: 0,
};

const CONSULTANCY_CONFIGURATION: BuiltInPresetConfiguration = {
  key: "consultancy",
  number: 1,
  title: "Consultancy",
  description:
    "Service-led consultancy website with advisory services, discovery booking and enquiry forms.",
  modules: {
    required: [...BASE_MODULES, "catalog", "appointments", "forms"],
    setupQuestions: [
      {
        key: "consulting_services",
        question: "Which advisory services and outcomes should lead the page?",
      },
      {
        key: "consultation_format",
        question: "What consultation length or format should visitors expect?",
      },
      {
        key: "qualification_questions",
        question: "Which qualification questions should the enquiry form ask?",
      },
    ],
  },
  vocabulary: {
    headline: "Practical advice for your next decision",
    intro:
      "See advisory services, book a discovery conversation and share the context your team needs.",
    servicesHeading: "Services",
    primaryAction: "View services",
    bookingAction: "Book a consultation",
  },
  templates: [
    sectionTemplate({
      key: "consultancy-hero",
      title: "Consultancy hero",
      purpose: "hero",
      industry: "consultancy",
      sectionTitle: "Practical advice for your next decision",
      subtitle:
        "See advisory services, book a discovery conversation and share the context your team needs.",
      heading: "Clarity for your next move",
      body: "Strategy reviews, operating assessments and implementation planning led by experienced advisers.",
      button: { label: "View services", href: "/services" },
      collections: ["consultancy-services"],
    }),
    sectionTemplate({
      key: "consultancy-services",
      title: "Consultancy service list",
      purpose: "services",
      industry: "consultancy",
      sectionTitle: "Consulting services",
      subtitle: "Compare engagements and expected outcomes before starting a conversation.",
      heading: "Advisory engagements",
      body: "Strategy reviews · Operating assessments · Implementation planning · Team workshops",
      collections: ["consultancy-services"],
    }),
  ],
  pages: [
    {
      pageKey: "consultancy-home",
      title: "Consultancy home",
      templateKeys: ["consultancy-hero", "consultancy-services"],
    },
    {
      pageKey: "consultancy-services",
      title: "Consultancy services",
      templateKeys: ["consultancy-services"],
    },
  ],
  defaults: {
    booking: { enabled: true, hidden: false },
    vocabulary: {
      headline: "Practical advice for your next decision",
      intro:
        "See advisory services, book a discovery conversation and share the context your team needs.",
      servicesHeading: "Services",
      primaryAction: "View services",
      bookingAction: "Book a consultation",
    },
    collections: [
      {
        key: "consultancy-services",
        fields: [
          textField("service", "Service", true),
          textField("description", "Description", false),
          textField("outcome", "Expected outcome", false),
        ],
      },
    ],
    paths: [
      "catalog.menu",
      "catalog.admin",
      "appointments.book",
      "appointments.admin",
      "forms.public",
      "forms.admin",
    ],
  },
  createdAt: 0,
};

const IMMIGRATION_CONFIGURATION: BuiltInPresetConfiguration = {
  key: "immigration",
  number: 1,
  title: "Immigration services",
  description:
    "Case-stage immigration website with private document checklist portal and structured enquiry forms.",
  modules: {
    required: [...BASE_MODULES, "documents", "forms"],
    setupQuestions: [
      {
        key: "case_types",
        question: "Which application or case types should the website describe?",
      },
      {
        key: "required_documents",
        question: "Which documents should clients prepare first?",
      },
      { key: "response_time", question: "What response time should enquiries expect?" },
    ],
  },
  vocabulary: {
    headline: "Clear steps for your immigration case",
    intro:
      "Understand the process, prepare documents securely and send structured enquiries before an assessment.",
    servicesHeading: "Case stages",
    primaryAction: "View process",
    bookingAction: null,
  },
  templates: [
    sectionTemplate({
      key: "immigration-hero",
      title: "Immigration hero",
      purpose: "hero",
      industry: "immigration",
      sectionTitle: "Clear steps for your immigration case",
      subtitle:
        "Understand the process, prepare documents securely and send structured enquiries before an assessment.",
      heading: "Your case, step by step",
      body: "Eligibility review, document checklist, application preparation and submission follow-up.",
      button: { label: "View process", href: "/process" },
      collections: ["immigration-stages"],
    }),
    sectionTemplate({
      key: "immigration-stages",
      title: "Immigration case stages",
      purpose: "process",
      industry: "immigration",
      sectionTitle: "Immigration case stages",
      subtitle: "Follow each stage and see which documents are needed before submission.",
      heading: "Case stages and documents",
      body: "Eligibility review · Document checklist · Application preparation · Submission follow-up",
      collections: ["immigration-stages"],
    }),
  ],
  pages: [
    {
      pageKey: "immigration-home",
      title: "Immigration home",
      templateKeys: ["immigration-hero", "immigration-stages"],
    },
    {
      pageKey: "immigration-process",
      title: "Immigration process",
      templateKeys: ["immigration-stages"],
    },
  ],
  defaults: {
    booking: { enabled: false, hidden: true },
    vocabulary: {
      headline: "Clear steps for your immigration case",
      intro:
        "Understand the process, prepare documents securely and send structured enquiries before an assessment.",
      servicesHeading: "Case stages",
      primaryAction: "View process",
      bookingAction: null,
    },
    collections: [
      {
        key: "immigration-stages",
        fields: [
          textField("stage", "Case stage", true),
          textField("summary", "Summary", false),
          textField("documents", "Required documents", false),
        ],
      },
    ],
    paths: ["documents.portal", "documents.admin", "forms.public", "forms.admin"],
  },
  createdAt: 0,
};

const CUSTOM_CONFIGURATION: BuiltInPresetConfiguration = {
  key: "custom",
  number: 1,
  title: "Custom",
  description:
    "Blank editable website draft with booking hidden; choose modules and pages as needed.",
  modules: {
    required: [...BASE_MODULES],
    setupQuestions: [
      { key: "business_focus", question: "What should the first page say about your business?" },
      {
        key: "first_page_goal",
        question: "What action should the first page invite visitors to take?",
      },
    ],
  },
  vocabulary: {
    headline: null,
    intro: null,
    servicesHeading: null,
    primaryAction: null,
    bookingAction: null,
  },
  templates: [],
  pages: [{ pageKey: "custom-home", title: "Home", templateKeys: [] }],
  defaults: {
    booking: { enabled: false, hidden: true },
    vocabulary: {
      headline: null,
      intro: null,
      servicesHeading: null,
      primaryAction: null,
      bookingAction: null,
    },
    collections: [],
    paths: ["website.editor", "website.releases"],
  },
  createdAt: 0,
};

export const PRESET_CONFIGURATIONS: readonly BuiltInPresetConfiguration[] = Object.freeze([
  DENTAL_CONFIGURATION,
  CLINIC_CONFIGURATION,
  CAFE_CONFIGURATION,
  CONSULTANCY_CONFIGURATION,
  IMMIGRATION_CONFIGURATION,
  CUSTOM_CONFIGURATION,
]);

export function getBuiltInPresetConfiguration(
  key: string,
  number: number,
): BuiltInPresetConfiguration | null {
  return (
    PRESET_CONFIGURATIONS.find((entry) => entry.key === key && entry.number === number) ?? null
  );
}

export function hasBuiltInPresetConfigurationKey(key: string): boolean {
  return PRESET_CONFIGURATIONS.some((entry) => entry.key === key);
}

const DENTAL_REVISED_CONFIGURATION: BuiltInPresetConfiguration = {
  key: "dental",
  number: 2,
  title: "Dental practice (revised)",
  description:
    "Revised dental configuration with updated treatment copy, aftercare planning and a follow-up page.",
  modules: {
    required: [...BASE_MODULES, "catalog", "appointments", "forms"],
    setupQuestions: [
      { key: "treatments", question: "Which treatments should appear first on the website?" },
      {
        key: "appointment_types",
        question: "What appointment types or visit lengths should be offered?",
      },
      {
        key: "practice_locations",
        question: "Which practice locations and opening hours should be published?",
      },
      {
        key: "aftercare_plan",
        question: "What aftercare guidance and review timing should follow treatment?",
      },
    ],
  },
  vocabulary: {
    headline: "Gentle dental care for every stage",
    intro:
      "Revised treatment information, appointment requests, preparation and aftercare for your visit.",
    servicesHeading: "Treatments and aftercare",
    primaryAction: "View treatments",
    bookingAction: "Book an appointment",
  },
  templates: [
    sectionTemplate({
      key: "dental-hero",
      title: "Dental practice hero",
      purpose: "hero",
      industry: "dental",
      sectionTitle: "Gentle dental care for every stage",
      subtitle:
        "Revised treatment information, appointment requests, preparation and aftercare for your visit.",
      heading: "Care that fits your day",
      body: "Preventive check-ups, hygiene visits, restorative treatment and aftercare planning.",
      button: { label: "View treatments", href: "/treatments" },
      collections: ["dental-treatments"],
    }),
    sectionTemplate({
      key: "dental-treatments",
      title: "Dental treatment list",
      purpose: "services",
      industry: "dental",
      sectionTitle: "Treatments we provide",
      subtitle: "Explore routine, restorative and aftercare support offered by the practice.",
      heading: "Routine, restorative and aftercare",
      body: "Check-ups · Hygiene visits · Fillings · Crowns · Emergency appointments · Aftercare reviews",
      collections: ["dental-treatments"],
    }),
    sectionTemplate({
      key: "dental-aftercare",
      title: "Dental aftercare guide",
      purpose: "aftercare",
      industry: "dental",
      sectionTitle: "Aftercare and next steps",
      subtitle: "Know what to expect after treatment and when to book a review.",
      heading: "Plan your follow-up",
      body: "Aftercare instructions · Review appointments · Contact the practice for concerns",
      button: { label: "Book a review", href: "/book" },
    }),
  ],
  pages: [
    {
      pageKey: "dental-home",
      title: "Dental home",
      templateKeys: ["dental-hero", "dental-treatments"],
    },
    { pageKey: "dental-treatments", title: "Treatments", templateKeys: ["dental-treatments"] },
    {
      pageKey: "dental-aftercare",
      title: "Aftercare",
      templateKeys: ["dental-aftercare"],
    },
  ],
  defaults: {
    booking: { enabled: true, hidden: false },
    vocabulary: {
      headline: "Gentle dental care for every stage",
      intro:
        "Revised treatment information, appointment requests, preparation and aftercare for your visit.",
      servicesHeading: "Treatments and aftercare",
      primaryAction: "View treatments",
      bookingAction: "Book an appointment",
    },
    collections: [
      {
        key: "dental-treatments",
        fields: [
          textField("treatment", "Treatment", true),
          textField("description", "Description", false),
          textField("price", "Price", false),
          textField("aftercare", "Aftercare notes", false),
        ],
      },
    ],
    paths: [
      "catalog.menu",
      "catalog.admin",
      "appointments.book",
      "appointments.admin",
      "forms.public",
      "forms.admin",
    ],
  },
  createdAt: 0,
};

const CAFE_REVISED_CONFIGURATION: BuiltInPresetConfiguration = {
  key: "cafe",
  number: 3,
  title: "Café (revised)",
  description:
    "Revised menu-focused café configuration with seasonal specials and updated guest guidance; booking stays hidden.",
  modules: {
    required: [...BASE_MODULES, "catalog"],
    setupQuestions: [
      {
        key: "menu_focus",
        question: "What menu items or specials should the café highlight first?",
      },
      { key: "service_style", question: "Is ordering at the counter or table service?" },
      { key: "seasonal_specials", question: "Which seasonal specials should rotate on the menu?" },
    ],
  },
  vocabulary: {
    headline: "Fresh coffee and seasonal menus",
    menuHeading: "Today's menu and specials",
    menuIntro: "Browse espresso, pour-over, pastries and rotating seasonal specials.",
    primaryAction: "View menu",
    bookingAction: null,
  },
  templates: [
    sectionTemplate({
      key: "cafe-menu-hero",
      title: "Café menu hero",
      purpose: "hero",
      industry: "cafe",
      sectionTitle: "Fresh coffee and seasonal menus",
      subtitle: "Browse today's menu of espresso, pour-over, pastries and seasonal specials.",
      heading: "Today's menu and specials",
      body: "Espresso, flat white, cold brew, pastries and rotating seasonal favourites.",
      button: { label: "View menu", href: "/menu" },
      collections: ["menu"],
    }),
    sectionTemplate({
      key: "cafe-menu-list",
      title: "Café menu list",
      purpose: "menu",
      industry: "cafe",
      sectionTitle: "Menu highlights",
      subtitle: "Seasonal menu and specials updated by the café team.",
      heading: "Coffee, kitchen and season",
      body: "Flat white · Cold brew · Croissant · Seasonal tart · Seasonal special",
      collections: ["menu"],
    }),
    sectionTemplate({
      key: "cafe-specials",
      title: "Café seasonal specials",
      purpose: "specials",
      industry: "cafe",
      sectionTitle: "Seasonal specials",
      subtitle: "Rotating drinks and kitchen specials for the current season.",
      heading: "What is new this season",
      body: "Seasonal espresso · Iced specials · Fresh bakes · Limited kitchen plates",
      collections: ["menu"],
    }),
  ],
  pages: [
    {
      pageKey: "home",
      title: "Café home",
      templateKeys: ["cafe-menu-hero", "cafe-menu-list"],
    },
    {
      pageKey: "menu",
      title: "Menu and specials",
      templateKeys: ["cafe-menu-list", "cafe-specials"],
    },
    { pageKey: "specials", title: "Specials", templateKeys: ["cafe-specials"] },
  ],
  defaults: {
    booking: { enabled: false, hidden: true },
    vocabulary: {
      headline: "Fresh coffee and seasonal menus",
      menuHeading: "Today's menu and specials",
      menuIntro: "Browse espresso, pour-over, pastries and rotating seasonal specials.",
      primaryAction: "View menu",
      bookingAction: null,
    },
    collections: [
      {
        key: "menu",
        fields: [
          textField("item", "Menu item", true),
          textField("description", "Description", false),
          textField("price", "Price", false),
          textField("season", "Season or specials note", false),
        ],
      },
    ],
    paths: ["catalog.menu", "catalog.admin", "website.editor", "website.releases"],
  },
  createdAt: 0,
};

export const PRESET_REVISIONS: readonly BuiltInPresetConfiguration[] = Object.freeze([
  DENTAL_REVISED_CONFIGURATION,
  CAFE_REVISED_CONFIGURATION,
]);

export function getBuiltInPresetRevision(
  key: string,
  number: number,
): BuiltInPresetConfiguration | null {
  return PRESET_REVISIONS.find((entry) => entry.key === key && entry.number === number) ?? null;
}

export function hasBuiltInPresetRevisionKey(key: string): boolean {
  return PRESET_REVISIONS.some((entry) => entry.key === key);
}
