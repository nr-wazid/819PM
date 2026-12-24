import type { LucideIcon } from "lucide-react";
import {
  Briefcase,
  CalendarDays,
  ChartColumn,
  CreditCard,
  Globe,
  LayoutDashboard,
  Megaphone,
  MessageSquare,
  Send,
  Settings2,
  Users,
  Workflow,
} from "lucide-react";
import type { NavSectionId } from "./nav";

export const SECTION_ICONS: Record<NavSectionId, LucideIcon> = {
  overview: LayoutDashboard,
  website: Globe,
  engagement: Megaphone,
  customers: Users,
  services: Briefcase,
  appointments: CalendarDays,
  marketing: Send,
  communications: MessageSquare,
  sales: CreditCard,
  automation: Workflow,
  analytics: ChartColumn,
  settings: Settings2,
};
