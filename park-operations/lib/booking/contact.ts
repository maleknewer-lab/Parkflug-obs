// Contact of a booking. Same e-mail = same customer, but the name / phone typed with a website booking
// may differ from the customer record (which a visitor must never overwrite). Those values are kept on
// the booking (contactFirstName / contactLastName / contactPhone) and win for that booking. Pure, tested.

export type ContactFields = { contactFirstName: string | null; contactLastName: string | null; contactPhone: string | null };
type Person = { firstName: string; lastName: string; phone: string | null };

/** Only the values that differ from the customer record are stored on the booking. */
export function contactSnapshot(customer: Person, typed: Person): ContactFields {
  const diff = (a: string | null, b: string | null) => ((b ?? "").trim() && (a ?? "").trim() !== (b ?? "").trim() ? (b ?? "").trim() : null);
  return {
    contactFirstName: diff(customer.firstName, typed.firstName),
    contactLastName: diff(customer.lastName, typed.lastName),
    contactPhone: diff(customer.phone, typed.phone),
  };
}

/** The booking with its customer as seen for this booking (booking contact over customer record). */
export function withContact<C extends Person, T extends { customer: C } & Partial<ContactFields>>(b: T): T {
  if (!b.contactFirstName && !b.contactLastName && !b.contactPhone) return b;
  return {
    ...b,
    customer: {
      ...b.customer,
      firstName: b.contactFirstName ?? b.customer.firstName,
      lastName: b.contactLastName ?? b.customer.lastName,
      phone: b.contactPhone ?? b.customer.phone,
    },
  };
}
