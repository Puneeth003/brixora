import type { TemplateDraft } from "./wa-template-types";

// Ready-made WhatsApp templates for broadcasts to clients (Admin → WhatsApp → Templates →
// Template library). Each one is checked against templateProblems() (Meta's rules) by the
// library's "Create" buttons before it is submitted. `vars` names each {{n}} in order, and
// `audience` says which CRM filter to send it with, shown on the card and in New broadcast.
//
// Utility templates must be about something the client already asked about (their
// enquiry, visit or deal) and carry no selling words, or Meta files them as Marketing.
// Marketing templates carry a "Stop promotions" button, which the webhook turns into an
// opt-out.

export type LibraryGroup = "utility" | "marketing" | "authentication";

export type LibraryTemplate = {
  group: LibraryGroup;
  /** Short title for the card. */
  title: string;
  /** What it's for, in one line. */
  purpose: string;
  /** The label of each {{n}} in the body, in order. */
  vars: string[];
  /** Which leads to send it to (New broadcast filters). */
  audience: string;
  draft: Omit<TemplateDraft, "language">;
};

const UTILITY_FOOTER = "Brixora";
const MARKETING_FOOTER = "Reply STOP to stop these messages";
const STOP = { type: "QUICK_REPLY", text: "Stop promotions" } as const;
const qr = (text: string) => ({ type: "QUICK_REPLY", text }) as const;

const SAMPLE = {
  name: "Anita",
  property: "3 BHK flat at Prestige Lakeside",
  locality: "Whitefield",
  link: "https://brixora.in/properties/BRX-2026-0042",
};

export const TEMPLATE_LIBRARY: LibraryTemplate[] = [
  // ----- Utility: about the client's own enquiry, visit or deal -----
  {
    group: "utility",
    title: "Price drop alert",
    purpose: "The price of a property the client enquired about has come down.",
    vars: ["name", "property", "locality", "old price", "new price", "link"],
    audience: "Leads → Enquired about this listing (only them, or Meta may treat it as marketing)",
    draft: {
      name: "price_drop_alert",
      category: "UTILITY",
      header: { format: "TEXT", text: "Price update", example: "" },
      body:
        "Hi {{1}}, the price of {{2}} in {{3}}, which you enquired about, has been revised from {{4}} to {{5}}.\n\n" +
        "See the updated details here: {{6}}\n\nReply to this message if you have any questions.",
      bodyExamples: [SAMPLE.name, SAMPLE.property, SAMPLE.locality, "₹1.25 Cr", "₹1.15 Cr", SAMPLE.link],
      footer: UTILITY_FOOTER,
      buttons: [],
    },
  },
  {
    group: "utility",
    title: "Property status update",
    purpose: "A property the client enquired about is sold, rented, available again or ready to move in.",
    vars: ["name", "property", "locality", "status"],
    audience: "Leads → Enquired about this listing",
    draft: {
      name: "property_status_update",
      category: "UTILITY",
      header: { format: "NONE" },
      body: "Hi {{1}}, an update on {{2}} in {{3}}, which you enquired about: it is now {{4}}.\n\nReply to this message if you'd like to see similar options.",
      bodyExamples: [SAMPLE.name, SAMPLE.property, SAMPLE.locality, "sold"],
      footer: UTILITY_FOOTER,
      buttons: [],
    },
  },
  {
    group: "utility",
    title: "Site visit reminder",
    purpose: "Reminder the day before (or morning of) a booked site visit.",
    vars: ["name", "property", "date & time", "agent", "address"],
    audience: "Leads with a site visit booked (pick them, or upload a list)",
    draft: {
      name: "site_visit_reminder",
      category: "UTILITY",
      header: { format: "NONE" },
      body:
        "Hi {{1}}, this is a reminder of your site visit to {{2}} on {{3}}.\n\n" +
        "{{4}} from Brixora will meet you there. Address: {{5}}\n\nPlease confirm below, or reply to reschedule.",
      bodyExamples: [SAMPLE.name, SAMPLE.property, "Sat 14 Nov, 11:00 AM", "Priya", "Prestige Lakeside, Varthur Road, Whitefield"],
      footer: UTILITY_FOOTER,
      buttons: [qr("Confirm"), qr("Reschedule")],
    },
  },
  {
    group: "utility",
    title: "Site visit feedback",
    purpose: "After a visit: did they like it?",
    vars: ["name", "property", "visit date"],
    audience: "Leads who visited (pick them, or upload a list)",
    draft: {
      name: "site_visit_feedback",
      category: "UTILITY",
      header: { format: "NONE" },
      body: "Hi {{1}}, thank you for visiting {{2}} on {{3}}. How did you find it?\n\nYour feedback helps us find the right home for you.",
      bodyExamples: [SAMPLE.name, SAMPLE.property, "14 Nov"],
      footer: UTILITY_FOOTER,
      buttons: [qr("Interested"), qr("Show me others"), qr("Not for me")],
    },
  },
  {
    group: "utility",
    title: "Enquiry follow-up",
    purpose: "Checking in on an enquiry that went quiet.",
    vars: ["name", "property or requirement"],
    audience: "Leads → Last contact: not in 7 days, open leads only",
    draft: {
      name: "enquiry_followup",
      category: "UTILITY",
      header: { format: "NONE" },
      body: "Hi {{1}}, we're following up on your enquiry about {{2}}. Are you still looking?\n\nReply to this message and our team will help you with the next steps.",
      bodyExamples: [SAMPLE.name, "the 3 BHK flat at Prestige Lakeside, Whitefield"],
      footer: UTILITY_FOOTER,
      buttons: [qr("Yes, still looking"), qr("Not now")],
    },
  },
  {
    group: "utility",
    title: "Documents request",
    purpose: "Ask for KYC or property documents to move a deal ahead.",
    vars: ["name", "property", "documents"],
    audience: "One lead, or leads at the negotiation / booking stage",
    draft: {
      name: "documents_request",
      category: "UTILITY",
      header: { format: "NONE" },
      body: "Hi {{1}}, to move ahead with {{2}}, please share the following: {{3}}.\n\nYou can reply to this message with photos or PDFs.",
      bodyExamples: [SAMPLE.name, SAMPLE.property, "PAN card, Aadhaar card and your last 3 salary slips"],
      footer: UTILITY_FOOTER,
      buttons: [],
    },
  },
  {
    group: "utility",
    title: "Payment reminder",
    purpose: "Booking amount, token or rent deposit due.",
    vars: ["name", "payment", "property", "due date"],
    audience: "One lead, or leads at the booking stage",
    draft: {
      name: "payment_reminder",
      category: "UTILITY",
      header: { format: "NONE" },
      body: "Hi {{1}}, this is a reminder that the {{2}} for {{3}} is due on {{4}}.\n\nReply to this message if you have any questions.",
      bodyExamples: [SAMPLE.name, "booking amount", SAMPLE.property, "20 Nov 2026"],
      footer: UTILITY_FOOTER,
      buttons: [],
    },
  },
  {
    group: "utility",
    title: "Agreement ready",
    purpose: "Sale or rental agreement ready to review and sign.",
    vars: ["name", "document", "property"],
    audience: "One lead, or leads at the agreement stage",
    draft: {
      name: "agreement_ready",
      category: "UTILITY",
      header: { format: "NONE" },
      body: "Hi {{1}}, the {{2}} for {{3}} is ready.\n\nPlease review it and reply to this message to confirm a convenient time to sign.",
      bodyExamples: [SAMPLE.name, "sale agreement", SAMPLE.property],
      footer: UTILITY_FOOTER,
      buttons: [],
    },
  },

  // ----- Marketing: offers and announcements -----
  {
    group: "marketing",
    title: "New listing match",
    purpose: "A new listing that suits what they're looking for.",
    vars: ["name", "property type", "locality", "price", "link"],
    audience: "Leads → Matches this listing",
    draft: {
      name: "new_listing_match",
      category: "MARKETING",
      header: { format: "TEXT", text: "New property for you", example: "" },
      body:
        "Hi {{1}}, a new {{2}} in {{3}} matches what you're looking for.\n\n" +
        "Price: {{4}}\nSee the photos and details: {{5}}\n\nTap below to book a site visit.",
      bodyExamples: [SAMPLE.name, "3 BHK flat", SAMPLE.locality, "₹1.15 Cr", SAMPLE.link],
      footer: MARKETING_FOOTER,
      buttons: [qr("Book a visit"), STOP],
    },
  },
  {
    group: "marketing",
    title: "Price drop offer",
    purpose: "Price drop announced to everyone in that area and budget (not only those who enquired).",
    vars: ["name", "property", "locality", "new price", "old price", "link"],
    audience: "Leads → Locality + Budget",
    draft: {
      name: "price_drop_offer",
      category: "MARKETING",
      header: { format: "TEXT", text: "Price drop", example: "" },
      body:
        "Good news, {{1}}! {{2}} in {{3}} is now {{4}}, down from {{5}}.\n\n" +
        "Properties at this price don't stay on the market for long. See it here: {{6}}\n\nTap below to book a site visit.",
      bodyExamples: [SAMPLE.name, SAMPLE.property, SAMPLE.locality, "₹1.15 Cr", "₹1.25 Cr", SAMPLE.link],
      footer: MARKETING_FOOTER,
      buttons: [qr("Book a visit"), STOP],
    },
  },
  {
    group: "marketing",
    title: "New project launch",
    purpose: "A new project by a builder, with a starting price.",
    vars: ["name", "project", "builder", "locality", "starting price"],
    audience: "Leads → Locality + Budget + Type",
    draft: {
      name: "new_project_launch",
      category: "MARKETING",
      header: { format: "TEXT", text: "New launch", example: "" },
      body: "Hi {{1}}, {{2}} by {{3}} is launching in {{4}}, with prices starting from {{5}}.\n\nReply to this message for the brochure and floor plans.",
      bodyExamples: [SAMPLE.name, "Lakeside Residences", "Prestige Group", SAMPLE.locality, "₹95 L"],
      footer: MARKETING_FOOTER,
      buttons: [qr("Send brochure"), STOP],
    },
  },
  {
    group: "marketing",
    title: "Open house invite",
    purpose: "Invite leads to an open house on a date.",
    vars: ["name", "property", "locality", "date & time"],
    audience: "Leads → Locality + Budget",
    draft: {
      name: "open_house_invite",
      category: "MARKETING",
      header: { format: "TEXT", text: "Open house", example: "" },
      body: "Hi {{1}}, you're invited to an open house at {{2}}, {{3}} on {{4}}.\n\nWalk in any time, or tap below to reserve a slot.",
      bodyExamples: [SAMPLE.name, SAMPLE.property, SAMPLE.locality, "Sunday 16 Nov, 10 AM to 5 PM"],
      footer: MARKETING_FOOTER,
      buttons: [qr("Reserve a slot"), STOP],
    },
  },
  {
    group: "marketing",
    title: "Still looking?",
    purpose: "Re-engage leads that went quiet.",
    vars: ["name", "locality"],
    audience: "Leads → Last contact: not in 30 days, open leads only",
    draft: {
      name: "still_looking",
      category: "MARKETING",
      header: { format: "NONE" },
      body: "Hi {{1}}, are you still looking for a home in {{2}}?\n\nWe have new options within your budget. Reply to this message and we'll send you a shortlist.",
      bodyExamples: [SAMPLE.name, SAMPLE.locality],
      footer: MARKETING_FOOTER,
      buttons: [qr("Send shortlist"), STOP],
    },
  },
  {
    group: "marketing",
    title: "List your property",
    purpose: "Ask owners and members to list with Brixora.",
    vars: ["name"],
    audience: "Website members, or sellers and landlords in Leads",
    draft: {
      name: "list_your_property",
      category: "MARKETING",
      header: { format: "NONE" },
      body: "Hi {{1}}, thinking of selling or renting out your property?\n\nList it with Brixora and our team will bring you serious buyers and tenants.",
      bodyExamples: [SAMPLE.name],
      footer: MARKETING_FOOTER,
      buttons: [{ type: "URL", text: "List your property", url: "https://brixora.in/post" }, STOP],
    },
  },
  {
    group: "marketing",
    title: "Referral request",
    purpose: "Ask happy clients to refer friends and family.",
    vars: ["name"],
    audience: "Leads → Stage: Won",
    draft: {
      name: "referral_request",
      category: "MARKETING",
      header: { format: "NONE" },
      body:
        "Hi {{1}}, thank you for choosing Brixora.\n\n" +
        "If a friend or family member is looking to buy, sell or rent a property, reply with their name and number and we'll take good care of them.",
      bodyExamples: [SAMPLE.name],
      footer: MARKETING_FOOTER,
      buttons: [STOP],
    },
  },
  {
    group: "marketing",
    title: "Festive greeting",
    purpose: "Festival wishes (Diwali, Ugadi, New Year…).",
    vars: ["name", "festival"],
    audience: "Everyone (Leads + members), skip anyone messaged in the last 7 days",
    draft: {
      name: "festive_greeting",
      category: "MARKETING",
      header: { format: "NONE" },
      body: "Hi {{1}}, warm wishes from all of us at Brixora this {{2}}.\n\nMay the year ahead bring you joy and a happy home.",
      bodyExamples: [SAMPLE.name, "Diwali"],
      footer: MARKETING_FOOTER,
      buttons: [STOP],
    },
  },

  // ----- Authentication (Meta writes the text) -----
  {
    group: "authentication",
    title: "Login code with expiry",
    purpose: "Login code with a security note and a 10-minute expiry. Link it to the login code in Settings once approved.",
    vars: ["code"],
    audience: "Sent by the website at login, not by broadcasts",
    draft: {
      name: "otp_login_secure",
      category: "AUTHENTICATION",
      header: { format: "NONE" },
      body: "",
      bodyExamples: [],
      footer: "",
      buttons: [],
      auth: { securityRecommendation: true, expiryMinutes: 10, buttonText: "Copy code" },
    },
  },
];

export const LIBRARY_GROUP_LABELS: Record<LibraryGroup, string> = {
  utility: "Utility",
  marketing: "Marketing",
  authentication: "Authentication",
};

/** The library entry for a Meta template name, if it came from the library. */
export function libraryEntry(name: string) {
  return TEMPLATE_LIBRARY.find((t) => t.draft.name === name) ?? null;
}
