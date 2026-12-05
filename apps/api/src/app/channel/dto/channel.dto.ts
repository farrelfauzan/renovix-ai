import { z } from "zod";
import { ChannelIconSchema } from "./channel-icon.dto";

export const CreateChannelSchema = z.object({
  name: z.string().min(1).max(100),
  icon: ChannelIconSchema.optional(),
  color: z.string().max(7).optional(),
});

export type CreateChannelDto = z.infer<typeof CreateChannelSchema>;

export const UpdateChannelSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  icon: ChannelIconSchema.optional(),
  color: z.string().max(7).optional(),
});

export type UpdateChannelDto = z.infer<typeof UpdateChannelSchema>;

/** The body of POST /channels/:id/agents. RNX-118: "sub" is no longer a role (400); agents call each other by links. */
export const AddAgentSchema = z.object({
  agentId: z.string().uuid(),
  role: z.enum(["primary"]).optional().default("primary"),
});

export type AddAgentDto = z.infer<typeof AddAgentSchema>;

export const ChatMessageSchema = z.object({
  message: z.string().min(1).max(32000),
  output_format: z.enum(["pdf", "docx", "xlsx"]).optional(),
});

export type ChatMessageDto = z.infer<typeof ChatMessageSchema>;
