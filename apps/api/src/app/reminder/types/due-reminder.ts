import type { Prisma } from "@generated/prisma/client.js";

/**
 * RNX-386: a due reminder as `ReminderRepository.findDueReminders` returns it: the reminder row with its agent (and the
 * agent's enabled tools) and its channel.
 */
export type DueReminder = Prisma.ReminderGetPayload<{
  include: { agent: { include: { tools: true } }; channel: true };
}>;
