import type { FastifyRequest } from "fastify";
import type { ApiKeyRequest } from "../../../common/types/api-key-request";

/** RNX-387: the request of the knowledge upload route: the API key's user and the multipart `file()` reader. */
export type KnowledgeUploadRequest = ApiKeyRequest & Pick<FastifyRequest, "file">;
