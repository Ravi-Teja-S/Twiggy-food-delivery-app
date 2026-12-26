import { describe, expect, it, vi } from "vitest";
import { POST as manual } from "@/app/api/orders/place/route";
import { POST as genie } from "@/app/api/chat/confirm/route";
import { toolInputSchemas } from "@/lib/tool-specs";

const mocks = vi.hoisted(() => ({
  place: vi.fn().mockResolvedValue({ status: "PLACED" }),
  chat: vi.fn().mockResolvedValue({ status: "PLACED" }),
}));
vi.mock("@/lib/auth", () => ({ getAuthenticatedUser: async () => ({ id: "owner" }) }));
vi.mock("@/lib/commerce", () => ({ placeOrder: mocks.place }));
vi.mock("@/lib/agent", () => ({ confirmChatOrder: mocks.chat }));

const confirmationId = "da7407ba-558a-4ff0-b866-bc431968262b";
const sessionId = "ea7407ba-558a-4ff0-b866-bc431968262b";
function request(body: object) {
  return new Request("http://localhost/", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
}

describe("delivery approval across ordering channels", () => {
  it.each([{}, {deliveryConfirmed:false}])("rejects unconfirmed destinations %j", async (fields) => {
    const body = {confirmationId, sessionId, ...fields};
    expect((await manual(request(body))).status).toBe(400);
    expect((await genie(request(body))).status).toBe(400);
    expect(toolInputSchemas.place_order.safeParse(body).success).toBe(false);
    expect(mocks.place).not.toHaveBeenCalled();
    expect(mocks.chat).not.toHaveBeenCalled();
  });

  it("passes approval against the exact preview through each client", async () => {
    const body = {confirmationId, deliveryConfirmed:true};
    expect((await manual(request(body))).status).toBe(201);
    expect(mocks.place).toHaveBeenCalledWith({id:"owner"}, confirmationId, false, true);
    expect((await genie(request({...body,sessionId}))).status).toBe(201);
    expect(mocks.chat).toHaveBeenCalledWith(sessionId, {id:"owner"}, false, confirmationId, true);
    expect(toolInputSchemas.place_order.parse(body)).toMatchObject(body);
  });
});
