import { GowaService } from "./gowa.service";
import type { AgentChannelRepository } from "../../agent/repository/agent-channel.repository";

// RNX-430: the GoWA client never sends a request while WHATSAPP_ENABLED is off. No database and no network: fetch is a
// spy and the GoWA host is made up.
const inputConfig = { gowaUrl: "http://gowa.invalid", apiToken: "made-up-token" };

describe("RNX-430: GowaService.sendMessage while WhatsApp is off", () => {
  const service = new GowaService({} as AgentChannelRepository);
  let mockFetch: jest.SpyInstance;

  beforeEach(() => {
    mockFetch = jest.spyOn(global, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
  });

  afterEach(() => {
    delete process.env.WHATSAPP_ENABLED;
    jest.restoreAllMocks();
  });

  it("unset (the production config): throws and sends no request", async () => {
    delete process.env.WHATSAPP_ENABLED;

    await expect(service.sendMessage("628222000222", "Hi", inputConfig)).rejects.toThrow("WhatsApp is off");

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("\"false\": throws and sends no request", async () => {
    process.env.WHATSAPP_ENABLED = "false";

    await expect(service.sendMessage("628222000222", "Hi", inputConfig)).rejects.toThrow("WhatsApp is off");

    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("control: \"true\" sends the message to GoWA", async () => {
    process.env.WHATSAPP_ENABLED = "true";

    await service.sendMessage("628222000222", "Hi", inputConfig);

    expect(mockFetch.mock.calls.map(([url]) => url)).toEqual(["http://gowa.invalid/api/messages/send"]);
  });
});
