// Hand-written row types matching db/schema.sql. Rows are normalised by src/lib/db.ts:
// timestamps are ISO strings, TINYINT(1) is boolean, JSON columns are parsed.

import type { Desk } from "./desks";

export type UserRole = "admin" | "agent" | "owner";
export type PropertyStatus =
  | "draft"
  | "pending"
  | "under_review"
  | "approved"
  | "rejected"
  | "sold_pending"
  | "sold"
  | "archived"
  | "expired";
export type ListingType = "sale" | "rent";
export type PropertyType =
  | "apartment"
  | "villa"
  | "independent_house"
  | "plot"
  | "commercial"
  | "office"
  | "shop"
  | "warehouse";
export type Furnishing = "unfurnished" | "semi_furnished" | "fully_furnished";
export type ChangeType = "price" | "details" | "sold";
export type RequestStatus = "pending" | "approved" | "rejected";
export type MessageStatus = "queued" | "sent" | "delivered" | "read" | "failed";
export type ProjectStatus = "upcoming" | "under_construction" | "ready";

export type Profile = {
  id: string;
  role: UserRole;
  name: string | null;
  phone: string | null;
  wa_opt_out: boolean;
  created_at: string;
};

export type Property = {
  id: string;
  reference_no: string;
  status: PropertyStatus;
  /** Status before it was archived; "Put back on website" may only return it there. */
  archived_from: Exclude<PropertyStatus, "draft" | "archived"> | null;
  listing_type: ListingType;
  property_type: PropertyType;
  title: string;
  description: string | null;
  price: number;
  price_negotiable: boolean;
  locality: string;
  city: string;
  private_address: string | null;
  private_landmark: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  area_sqft: number | null;
  furnishing: Furnishing | null;
  floor: string | null;
  property_age: string | null;
  available_from: string | null;
  amenities: string[];
  builder_id: string | null;
  project_id: string | null;
  rera_no: string | null;
  featured: boolean;
  owner_id: string;
  /** Channel partner who submitted it (their "Submit a property" form), else null. */
  partner_id?: string | null;
  /** In the bin since (migration 017), else null. */
  deleted_at?: string | null;
  /** Private map pin dropped by the owner (DECIMAL comes back as a number). */
  latitude: number | null;
  longitude: number | null;
  submitted_at: string | null;
  owner_consent_at: string | null;
  owner_consent_version: string | null;
  reviewed_by: string | null;
  approved_at: string | null;
  verified_at: string | null;
  verified_by: string | null;
  /** Approved without the site audit (admin's choice); never shown as verified. */
  audit_skipped_at?: string | null;
  audit_skipped_by?: string | null;
  audit_skip_reason?: string | null;
  rejected_reason: string | null;
  sold_at: string | null;
  expires_at: string | null;
  original_submission: Record<string, unknown> | null;
  internal_notes: string | null;
  created_at: string;
  updated_at: string;
};

export type PublicProperty = Pick<
  Property,
  | "id"
  | "reference_no"
  | "listing_type"
  | "property_type"
  | "title"
  | "description"
  | "price"
  | "price_negotiable"
  | "locality"
  | "city"
  | "bedrooms"
  | "bathrooms"
  | "area_sqft"
  | "furnishing"
  | "floor"
  | "property_age"
  | "available_from"
  | "amenities"
  | "rera_no"
  | "featured"
  | "approved_at"
  | "verified_at"
  | "updated_at"
> & {
  builder_name: string | null;
  builder_rera_no: string | null;
  project_name: string | null;
  project_rera_no: string | null;
  cover_path: string | null;
};

export type MyProperty = Pick<
  Property,
  | "id"
  | "reference_no"
  | "status"
  | "listing_type"
  | "property_type"
  | "title"
  | "description"
  | "price"
  | "price_negotiable"
  | "locality"
  | "city"
  | "private_address"
  | "bedrooms"
  | "bathrooms"
  | "area_sqft"
  | "furnishing"
  | "available_from"
  | "rejected_reason"
  | "submitted_at"
  | "approved_at"
  | "sold_at"
  | "expires_at"
  | "created_at"
> & { cover_path: string | null };

export type PropertyImage = {
  id: string;
  property_id: string;
  storage_path: string;
  watermarked_path: string;
  sort_order: number;
  is_cover: boolean;
  is_visible: boolean;
  approved: boolean;
  change_request_id: string | null;
  uploaded_by: string | null;
  created_at: string;
};

export type Builder = {
  id: string;
  name: string;
  rera_no: string | null;
  contact_name: string | null;
  phone: string | null;
  notes: string | null;
  created_at: string;
};

export type Project = {
  id: string;
  builder_id: string;
  name: string;
  locality: string | null;
  rera_no: string | null;
  status: ProjectStatus;
  created_at: string;
};

export type ChangeRequest = {
  id: string;
  property_id: string;
  type: ChangeType;
  proposed: ProposedChange;
  status: RequestStatus;
  requested_at: string;
  submitted: boolean;
  reviewed_by: string | null;
  reviewed_at: string | null;
  admin_note: string | null;
};

export type ProposedChange = {
  price?: number;
  price_negotiable?: boolean;
  description?: string;
  available_from?: string | null;
  hide_image_ids?: string[];
  note?: string;
};

export type Enquiry = {
  id: string;
  property_id: string | null;
  name: string;
  phone: string;
  message: string | null;
  created_at: string;
  forwarded: boolean;
  forward_error: string | null;
  client_id: string | null;
  user_id: string | null;
};

export type EnquiryMessage = {
  id: string;
  enquiry_id: string;
  sender: "staff" | "member";
  author_id: string | null;
  body: string;
  read_at: string | null;
  created_at: string;
};

export type Message = {
  id: string;
  recipient_phone: string;
  template_name: string;
  payload: { params?: string[] };
  wa_message_id: string | null;
  status: MessageStatus;
  error: string | null;
  attempts: number;
  enquiry_id: string | null;
  created_at: string;
  updated_at: string;
};

export type ActivityLog = {
  id: string;
  entity_type: string;
  entity_id: string;
  action: string;
  actor_type: "admin" | "owner" | "system";
  actor_id: string | null;
  diff: Record<string, unknown> | null;
  created_at: string;
};

// ---------------------------------------------------------------------------
// CRM
// ---------------------------------------------------------------------------

export type AgentType = "agent" | "broker" | "auditor";

export type Agent = {
  id: string;
  role: "admin" | "agent";
  is_active: boolean;
  agent_type: AgentType | null;
  /** The desk this staff ID works; null = no desk. */
  desk: Desk | null;
  name: string | null;
  email: string | null;
  work_phone: string | null;
  company: string | null;
  rera_no: string | null;
  commission_pct: number | null;
  notes: string | null;
  has_password: boolean;
  created_at: string;
};

export type ClientType = "buyer" | "tenant" | "seller" | "landlord" | "investor";
/**
 * A lead's stage: a lead_stages.stage_key of the lead's desk (see src/lib/lead-stages.ts).
 * Every desk has "new", "won" and "lost"; other keys are custom per desk. Open = not won / lost.
 */
export type ClientStatus = string;
/** The stage keys every desk has (system stages, renameable but never deleted). */
export type SystemStageKey = "new" | "won" | "lost";
/** The six stages each desk started with (migration 014 seed). */
export type DefaultStageKey = "new" | "contacted" | "site_visit" | "negotiation" | "won" | "lost";
/** A lead_sources.source_key (see src/lib/lead-sources.ts). */
export type ClientSource = string;
export type LeadTemperature = "hot" | "warm" | "cold";

export type Client = {
  id: string;
  name: string;
  phone: string;
  alt_phone: string | null;
  email: string | null;
  type: ClientType;
  /** Set by lead assignment; null = not decided (see clientDesk() in desks.ts). */
  desk: Desk | null;
  status: ClientStatus;
  source: ClientSource;
  listing_type: ListingType | null;
  property_types: PropertyType[];
  /** Residential / commercial / plot, when known (lead routing, migration 026). */
  property_category: "residential" | "commercial" | "plot" | null;
  localities: string | null;
  bedrooms: number | null;
  budget_min: number | null;
  budget_max: number | null;
  notes: string | null;
  lost_reason: string | null;
  property_id: string | null;
  assigned_to: string | null;
  broker_id: string | null;
  next_follow_up: string | null;
  last_contact_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  // CRM pipelines (migration 014)
  /** When the lead entered its current stage (SLA timer). */
  stage_changed_at: string;
  /** First call / WhatsApp / email / meeting / visit logged by staff. */
  first_contact_at: string | null;
  temperature: LeadTemperature | null;
  is_hot: boolean;
  is_highlighted: boolean;
  about_to_convert: boolean;
  /** Expected deal value in rupees (sale price or monthly rent). */
  deal_value: number | null;
  /** Custom field values by lead_custom_fields.field_key. */
  custom_json: Record<string, CustomFieldValue> | null;
  /** The lead integration that delivered the lead. */
  integration_id: number | null;
  /** Where exactly it came from: Facebook form, campaign, ad (lead routing). */
  source_meta: Record<string, string> | null;
  /** In Trash since (soft delete); null = live. */
  deleted_at: string | null;
  deleted_by: string | null;
};

export type CustomFieldValue = string | number | boolean | null;

export type ClientActivityType =
  | "note"
  | "call"
  | "whatsapp"
  | "email"
  | "meeting"
  | "site_visit"
  | "status"
  | "assigned"
  | "enquiry"
  | "shortlist"
  | "deal"
  // CRM pipelines (migration 014; client_activities.type is VARCHAR(30) now)
  | "reminder"
  | "file"
  | "tag"
  | "temperature"
  | "field"
  | "trash"
  | "restore"
  | "import"
  | "integration";

export type ClientActivity = {
  id: string;
  client_id: string;
  type: ClientActivityType;
  body: string | null;
  property_id: string | null;
  actor_id: string | null;
  created_at: string;
  /** Set when a note was edited. */
  edited_at: string | null;
};

// ---------------------------------------------------------------------------
// CRM pipelines (migration 014)
// ---------------------------------------------------------------------------

export type StageKind = "open" | "won" | "lost";

/** lead_stages row. */
export type LeadStageRow = {
  id: number;
  desk: Desk;
  stage_key: string;
  label: string;
  color: string;
  position: number;
  sla_hours: number | null;
  kind: StageKind;
  is_system: boolean;
  created_at: string;
  updated_at: string;
};

export type ClientStageChange = {
  id: number;
  client_id: string | null;
  desk: Desk | null;
  from_stage: string | null;
  to_stage: string;
  /** Who moved it (changeClientStage); null = automatic or unknown. */
  changed_by: string | null;
  changed_at: string;
};

export type LeadSourceRow = {
  id: number;
  source_key: string;
  label: string;
  position: number;
  is_active: boolean;
  is_system: boolean;
  created_at: string;
  updated_at: string;
};

export type CustomFieldType = "text" | "number" | "date" | "select" | "checkbox" | "textarea";

export type LeadCustomField = {
  id: number;
  /** null = every desk. */
  desk: Desk | null;
  field_key: string;
  label: string;
  field_type: CustomFieldType;
  options_json: string[] | null;
  is_required: boolean;
  show_in_list: boolean;
  position: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type LeadTag = { id: number; label: string; color: string; position: number; is_active: boolean; created_at: string };
export type ClientTag = { client_id: string; tag_id: number; created_by: string | null; created_at: string };

export type LeadReminder = {
  id: string;
  client_id: string;
  user_id: string | null;
  remind_at: string;
  message: string;
  done_at: string | null;
  done_by: string | null;
  snoozed: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type ClientFile = {
  id: string;
  client_id: string;
  /** Key in the private "lead-files" storage bucket: <client_id>/<uuid>.<ext>. */
  storage_path: string;
  original_name: string;
  mime: string;
  size_bytes: number;
  uploaded_by: string | null;
  created_at: string;
};

export type TeamRole = "manager" | "tl" | "member";
export type Team = { id: number; name: string; desk: Desk | null; description: string | null; is_active: boolean; created_by: string | null; created_at: string; updated_at: string };
export type TeamMember = { team_id: number; user_id: string; role: TeamRole; created_at: string };

export type LeadIntegrationType = "webhook" | "fb_lead_ads";
export type LeadIntegration = {
  id: number;
  type: LeadIntegrationType;
  name: string;
  desk: Desk | null;
  client_type: ClientType | null;
  default_stage: string;
  default_source: string | null;
  token: string;
  /** encrypt()ed; never sent to the browser. */
  signing_secret_enc: string | null;
  require_signature: boolean;
  page_id: string | null;
  /** encrypt()ed JSON; never sent to the browser. */
  config_enc: string | null;
  is_active: boolean;
  received_count: number;
  last_received_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
export type LeadIntegrationOutcome = "created" | "merged" | "duplicate" | "rejected" | "error" | "test";
export type LeadIntegrationEvent = {
  id: number;
  integration_id: number;
  received_at: string;
  outcome: LeadIntegrationOutcome;
  external_id: string | null;
  client_id: string | null;
  summary: string | null;
  error: string | null;
  ip_hash: string | null;
};

export type AssignmentMatchType = "any" | "source" | "integration";
export type AssignmentStrategy = "round_robin" | "random" | "first" | "weighted";
export type AssignmentRule = {
  id: number;
  name: string;
  desk: Desk | null;
  match_type: AssignmentMatchType;
  match_value: string | null;
  strategy: AssignmentStrategy;
  priority: number;
  is_active: boolean;
  rr_cursor: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
export type AssignmentRuleTarget = {
  id: number;
  rule_id: number;
  target_type: "user" | "team";
  user_id: string | null;
  team_id: number | null;
  weight: number;
  team_mode: "round_robin" | "manager";
  team_rr_cursor: number;
  position: number;
};

export type DocumentType = "sale_deed" | "khata" | "rtc" | "encumbrance" | "tax_receipt" | "rera" | "rental_agreement" | "id_proof" | "other";

export type PropertyDocument = {
  id: string;
  property_id: string;
  doc_type: DocumentType;
  storage_path: string;
  original_name: string | null;
  mime_type: string;
  size_bytes: number;
  status: "pending" | "accepted" | "rejected";
  review_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  uploaded_by: string | null;
  created_at: string;
};

export type SiteVerification = {
  id: string;
  property_id: string;
  status: "scheduled" | "completed" | "cancelled";
  result: "verified" | "issues" | null;
  scheduled_at: string | null;
  assigned_to: string | null;
  visited_at: string | null;
  checklist: Record<string, boolean> | null;
  notes: string | null;
  latitude: number | null;
  longitude: number | null;
  location_accuracy_m: number | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

// ---------------------------------------------------------------------------
// Shortlists sent to leads (/s/<token>)
// ---------------------------------------------------------------------------

export type LeadShortlist = {
  id: string;
  token: string;
  client_id: string;
  created_by: string | null;
  title: string | null;
  note: string | null;
  sent_at: string | null;
  first_viewed_at: string | null;
  created_at: string;
  expires_at: string | null;
};

export type LeadShortlistItem = { shortlist_id: string; property_id: string; sort_order: number };

export type LeadShortlistView = { id: number; shortlist_id: string; property_id: string | null; viewed_at: string; ip_hash: string | null };

// ---------------------------------------------------------------------------
// Deals & commission
// ---------------------------------------------------------------------------

export type DealStatus = "in_progress" | "closed" | "cancelled";
export type FeeStatus = "pending" | "partly_paid" | "paid";

export type Deal = {
  id: string;
  client_id: string | null;
  property_id: string | null;
  desk: Desk;
  deal_type: ListingType;
  title: string;
  /** Sale price, or monthly rent. */
  deal_value: number;
  fee_pct: number | null;
  /** Brokerage fee due to us. */
  fee_amount: number;
  agent_id: string | null;
  agent_share_pct: number | null;
  partner_id: string | null;
  partner_share_pct: number | null;
  status: DealStatus;
  fee_status: FeeStatus;
  fee_received: number;
  partner_paid: boolean;
  partner_paid_at: string | null;
  closed_at: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** One staff member on a deal (deal_staff): their share of the fee and whether it was paid out. */
export type DealStaff = {
  deal_id: string;
  user_id: string;
  share_pct: number | null;
  sort: number;
  paid: boolean;
  paid_at: string | null;
};

// ---------------------------------------------------------------------------
// Listing views (owner performance)
// ---------------------------------------------------------------------------

/** Public listing views per India day. */
export type PropertyViewStat = { property_id: string; day: string; views: number };

export type ActionState = { ok: boolean; error?: string; message?: string } | null;
