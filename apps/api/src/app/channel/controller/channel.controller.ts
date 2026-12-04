import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  Req,
  Res,
  HttpCode,
  ParseUUIDPipe,
  BadRequestException,
  Logger,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { Access } from "../../../common/decorators/access.decorator";
import type { FastifyReply } from "fastify";
import { ChannelService } from "../service/channel.service";
import { ChannelChatService } from "../service/channel-chat.service";
import { S3Service } from "../../knowledge/service/s3.service";
import { DocumentService } from "../../document/service/document.service";
import { ProviderRouter } from "../../providers/provider-router";
import { ModelRegistryService } from "../../config/model-registry.service";
import { PlatformSettingsService } from "../../offers/service/platform-settings.service";
import { toTimeBudgetMs } from "../../providers/utils/to-time-budget-ms";
import { buildDocumentSummary } from "../../../common/utils/build-document-summary";
import { guardSseStream } from "../../../common/utils/guard-sse-stream";
import type { SseStream } from "../../../common/utils/sse-stream";
import { codedRefusalOf } from "../../../common/utils/coded-refusal-of";
import {
  CreateChannelSchema,
  UpdateChannelSchema,
  AddAgentSchema,
  ChatMessageSchema,
  type ChatMessageDto,
} from "../dto/channel.dto";
import { createInvalidBodyException } from "../../../common/utils/create-invalid-body-exception";
import { readErrorMessage } from "../../../common/utils/read-error-message";
import type { AuthenticatedRequest } from "../../../common/types/authenticated-request";

@Controller("channels")
@Access({ auth: ["session"] })
export class ChannelController {
  private readonly logger = new Logger(ChannelController.name);

  constructor(
    private readonly channelService: ChannelService,
    private readonly chatService: ChannelChatService,
    private readonly s3Service: S3Service,
    private readonly documentService: DocumentService,
    private readonly providerRouter: ProviderRouter,
    private readonly registry: ModelRegistryService,
    private readonly settings: PlatformSettingsService,
  ) {}

  @Post()
  @HttpCode(201)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  async create(@Body() body: unknown, @Req() req: AuthenticatedRequest) {
    const parsed = CreateChannelSchema.safeParse(body);
    if (!parsed.success) {
      throw createInvalidBodyException(parsed.error);
    }
    return this.channelService.create(req.user.userId, parsed.data);
  }

  @Post("upload-icon")
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  async uploadIconStandalone(@Req() req: AuthenticatedRequest) {
    const userId = req.user.userId;
    const file = await req.file();
    if (!file) {
      throw new BadRequestException("No file uploaded");
    }

    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/gif",
      "image/webp",
      "image/svg+xml",
    ];
    if (!allowedTypes.includes(file.mimetype)) {
      throw new BadRequestException(
        "Invalid file type. Allowed: jpeg, png, gif, webp, svg",
      );
    }

    const buffer = await file.toBuffer();
    if (buffer.length > 5 * 1024 * 1024) {
      throw new BadRequestException("File size exceeds 5MB limit");
    }

    const ext = file.filename.split(".").pop() || "png";
    const key = `channels/${userId}/icons/${Date.now()}.${ext}`;

    await this.s3Service.upload(key, buffer, file.mimetype);

    return { icon: key };
  }

  @Get()
  async list(@Req() req: AuthenticatedRequest) {
    return this.channelService.list(req.user.userId);
  }

  /** RNX-126: the caller's deleted channels with their purgeAt (declared before `:id`). */
  @Get("deleted")
  async listDeleted(@Req() req: AuthenticatedRequest) {
    return this.channelService.listDeleted(req.user.userId);
  }

  @Get(":id")
  async findById(@Param("id", ParseUUIDPipe) id: string, @Req() req: AuthenticatedRequest) {
    return this.channelService.findById(req.user.userId, id);
  }

  @Patch(":id")
  async update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const parsed = UpdateChannelSchema.safeParse(body);
    if (!parsed.success) {
      throw createInvalidBodyException(parsed.error);
    }
    return this.channelService.update(req.user.userId, id, parsed.data);
  }

  @Delete(":id")
  @HttpCode(204)
  async delete(@Param("id", ParseUUIDPipe) id: string, @Req() req: AuthenticatedRequest) {
    return this.channelService.delete(req.user.userId, id);
  }

  /** RNX-126: restores the caller's deleted channel (the owner only, as delete). */
  @Post(":id/restore")
  @HttpCode(200)
  async restore(@Param("id", ParseUUIDPipe) id: string, @Req() req: AuthenticatedRequest) {
    return this.channelService.restore(req.user.userId, id);
  }

  // ─── Icon Upload ───

  @Post(":id/icon")
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  async uploadIcon(
    @Param("id", ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    const userId = req.user.userId;
    const file = await req.file();
    if (!file) {
      throw new BadRequestException("No file uploaded");
    }

    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/gif",
      "image/webp",
      "image/svg+xml",
    ];
    if (!allowedTypes.includes(file.mimetype)) {
      throw new BadRequestException(
        "Invalid file type. Allowed: jpeg, png, gif, webp, svg",
      );
    }

    const buffer = await file.toBuffer();
    if (buffer.length > 5 * 1024 * 1024) {
      throw new BadRequestException("File size exceeds 5MB limit");
    }

    const ext = file.filename.split(".").pop() || "png";
    const key = `channels/${userId}/${id}/${Date.now()}.${ext}`;

    // RNX-297: 404 before the file is stored, not after (the update below was the first check of the channel)
    await this.channelService.findById(userId, id);
    await this.s3Service.upload(key, buffer, file.mimetype);

    const iconUrl = `${key}`;
    await this.channelService.update(userId, id, { icon: iconUrl });

    return { icon: iconUrl };
  }

  // ─── Agent Management ───

  @Post(":id/agents")
  @HttpCode(201)
  async addAgent(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const parsed = AddAgentSchema.safeParse(body);
    if (!parsed.success) {
      throw createInvalidBodyException(parsed.error);
    }
    return this.channelService.addAgent(
      req.user.userId,
      id,
      parsed.data.agentId,
      parsed.data.role,
    );
  }

  @Delete(":id/agents/:agentId")
  @HttpCode(204)
  async removeAgent(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("agentId", ParseUUIDPipe) agentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.channelService.removeAgent(req.user.userId, id, agentId);
  }

  // ─── Messages (per user per agent room) ───

  @Get(":id/agents/:agentId/messages")
  async getMessages(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("agentId", ParseUUIDPipe) agentId: string,
    @Query("limit") limit: string,
    @Query("offset") offset: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.channelService.getMessages(
      req.user.userId,
      id,
      agentId,
      limit ? parseInt(limit) : 50,
      offset ? parseInt(offset) : 0,
    );
  }

  @Delete(":id/agents/:agentId/messages")
  @HttpCode(204)
  async clearMessages(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("agentId", ParseUUIDPipe) agentId: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.channelService.clearMessages(req.user.userId, id, agentId);
  }

  // ─── Chat (SSE stream per user per agent room) ───

  @Post(":id/agents/:agentId/chat")
  @HttpCode(200)
  @Throttle({ default: { ttl: 60000, limit: 20 } })
  async chat(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("agentId", ParseUUIDPipe) agentId: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
    @Res() res: FastifyReply,
  ) {
    const parsed = ChatMessageSchema.safeParse(body);
    if (!parsed.success) {
      throw createInvalidBodyException(parsed.error);
    }
    // RNX-171: an error after the SSE headers ends that stream, not the process.
    return guardSseStream({
      response: res.raw,
      logger: this.logger,
      stream: (sse) => this.streamChat(id, agentId, parsed.data, req, res, sse),
    });
  }

  // RNX-42: `sse.signal` is aborted when the client leaves; RNX-24a (D336): the run gets it, so no further model call starts and no answer is stored.
  private async streamChat(id: string, agentId: string, input: ChatMessageDto, req: AuthenticatedRequest, res: FastifyReply, sse: SseStream) {
    const userId = req.user.userId;

    // RX-178 (review B1), RNX-200: the room access check, the fixed 400 for an unusable model and the run's 402s
    // (credits, per-run cap) are real HTTP answers, before the SSE headers and the classifier call.
    await this.chatService.assertRunCanStart(userId, id, agentId, input.message);

    // Setup SSE streaming. RNX-42: the helper sends the heartbeat and CORS from the app's allow-list, not the request's origin.
    sse.open();

    req.raw.socket.setTimeout(180000);

    try {
      // Classify document intent via LLM
      const detectedFormat =
        input.output_format ||
        (await this.classifyDocumentIntent(input.message));
      this.logger.log(`[chat] detectedFormat=${detectedFormat}`);

      if (detectedFormat) {
        sse.writeJson({ status: "generating_document" });
      } else {
        sse.writeJson({ status: "understanding" });
      }

      const result = await this.chatService.chat(
        userId,
        id,
        agentId,
        input.message,
        { ...(detectedFormat && { documentFormat: detectedFormat }), signal: sse.signal },
      );

      // RNX-222: the document this run's own create_document call generated, if it was called
      const toolDocumentResult = result.document;

      if (toolDocumentResult) {
        // Document generated via tool call
        const summary = buildDocumentSummary(
          input.message,
          toolDocumentResult.format,
        );
        if (result.assistantMessageId) {
          const { key: _key, ...docForAttach } = toolDocumentResult;
          await this.channelService.attachDocumentToMessage(
            userId,
            id,
            agentId,
            result.assistantMessageId,
            summary,
            docForAttach,
          );
        }
        const chunk = JSON.stringify({
          choices: [{ delta: { content: summary } }],
        });
        sse.writeData(chunk);
        const { key: _key, ...document } = toolDocumentResult;
        sse.writeJson({ document });
      } else if (detectedFormat && result.content) {
        // Fallback: classifier detected format
        this.logger.log(
          `[chat] Generating ${detectedFormat} document, content length=${result.content.length}`,
        );
        try {
          const document = await this.documentService.generate(
            result.content,
            detectedFormat,
          );
          // Send a short summary message instead of full content
          const summary = buildDocumentSummary(
            input.message,
            detectedFormat,
          );
          if (result.assistantMessageId) {
            await this.channelService.attachDocumentToMessage(
              userId,
              id,
              agentId,
              result.assistantMessageId,
              summary,
              document,
            );
          }
          const chunk = JSON.stringify({
            choices: [{ delta: { content: summary } }],
          });
          sse.writeData(chunk);
          sse.writeJson({ document });
        } catch (err: unknown) {
          this.logger.error(
            `Document generation failed: ${readErrorMessage(err)}`,
            err instanceof Error ? err.stack : undefined,
          );
          // Fall back to showing full content if doc generation fails
          const chunk = JSON.stringify({
            choices: [{ delta: { content: result.content } }],
          });
          sse.writeData(chunk);
        }
      } else {
        // No document — send the full content as usual
        const chunk = JSON.stringify({
          choices: [{ delta: { content: result.content } }],
        });
        sse.writeData(chunk);
      }

      sse.writeJson({ done: true });

      sse.writeData("[DONE]");
      sse.end();
    } catch (error: unknown) {
      this.logger.error(`Channel chat error: ${readErrorMessage(error)}`, error instanceof Error ? error.stack : undefined);

      // RNX-200: a refusal with a code (402 CREDITS_EXHAUSTED, RUN_CAP_EXCEEDED) goes to the stream guard, which
      // sends its code in the error event.
      if (!res.raw.headersSent || codedRefusalOf(error)) {
        throw error;
      }

      sse.writeJson({ error: { message: readErrorMessage(error) } });
      sse.end();
    }
  }

  private async classifyDocumentIntent(
    message: string,
  ): Promise<string | null> {
    try {
      // RX-178: the cheapest resolvable Standard model, never a hard-coded vendor id.
      const connection = await this.registry.resolveCheapestConnection("standard");
      // RNX-325: the call carries the model-call time budget (RNX-44), so a hanging provider cannot hold the answer.
      const timeBudgetMs = toTimeBudgetMs(await this.settings.getSetting("modelCallBudgetSeconds"));
      const response = await this.providerRouter.chat({
        model: connection.slug,
        connection,
        messages: [
          {
            role: "system",
            content:
              "You classify user messages. If the user is asking to generate/create/export a downloadable document, reply with ONLY the format: pdf, docx, or xlsx. If the user mentions Google Sheets, Google Docs, Google Slides, or any cloud-based document service, reply with: none (we cannot create those). If not a document request, reply with: none. No explanation.",
          },
          { role: "user", content: message },
        ],
        max_tokens: 200,
        temperature: 0,
        ...(timeBudgetMs && { timeBudgetMs }),
      });
      const raw = response.choices[0]?.message?.content ?? "";
      this.logger.log(
        `[classifyDocumentIntent] full response=${JSON.stringify(response.choices[0])}`,
      );
      // Extract format from anywhere in the response
      const lower = raw.toLowerCase();
      if (lower.includes("pdf")) return "pdf";
      if (lower.includes("docx")) return "docx";
      if (lower.includes("xlsx")) return "xlsx";
      return null;
    } catch (err: unknown) {
      this.logger.warn(`Document intent classification failed: ${readErrorMessage(err)}`);
      return null;
    }
  }
}
