// Booking helpers (Batch 6, Step 6): turn the appointment an agent
// collected (chat widget or test call) into a real booking row. Pure
// functions, so they are unit-tested in /tmp/b6_step6.test.ts.
import type { Booking } from './types';

/** The appointment the caller gave, if any — `appointment` first, then
 *  the older `reservation` field name. */
export function appointmentFromCollected(collected?: Record<string, string>): string | undefined {
  return collected?.appointment || collected?.reservation || undefined;
}

/** Build a booking from collected data, or null when no appointment was
 *  given (then the lead stays a lead — no fake booking is created). */
export function buildBookingFromCollected(args: {
  leadId: string;
  clientId: string;
  agentId: string;
  name: string;
  phone: string;
  collected?: Record<string, string>;
  source: 'chat_widget' | 'test_call';
}): Omit<Booking, 'id' | 'demo' | 'at'> | null {
  const appointment = appointmentFromCollected(args.collected);
  if (!appointment || !args.agentId) return null;
  return {
    leadId: args.leadId,
    clientId: args.clientId,
    agentId: args.agentId,
    name: args.name,
    phone: args.phone,
    service: args.collected?.service ?? '',
    appointment,
    status: 'booked',
    source: args.source,
  };
}
