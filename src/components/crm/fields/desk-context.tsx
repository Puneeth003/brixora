"use client";

import { createContext, useContext } from "react";
import type { Desk } from "@/lib/desks";

// The desk the client form is set to right now (its Desk, Client type and Looking to
// fields), so the custom field inputs inside it follow a change of desk before saving.
// null outside a ClientForm.
export const ClientFormDeskContext = createContext<Desk | null>(null);

export const useClientFormDesk = () => useContext(ClientFormDeskContext);
