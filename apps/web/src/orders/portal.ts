import type { PortalLinkRecord, UnitOfWorkContext } from "@sbp/database";
import { buildPortalOrderProjection, OrderError } from "./common";

export async function listPortalOrders(tx: UnitOfWorkContext, links: readonly PortalLinkRecord[]) {
  const orders = [];
  for (const link of links) {
    const contact = await tx.crm.getContact(link.contactId);
    if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) continue;
    const records = await tx.orders.listOrders({ contactId: contact.id });
    for (const order of records) {
      const milestones = await tx.orders.listMilestones(order.id);
      const facts = await tx.orders.listProgressFacts(order.id);
      orders.push(buildPortalOrderProjection(order, milestones, facts));
    }
  }
  return orders;
}

export async function getPortalOrder(
  tx: UnitOfWorkContext,
  links: readonly PortalLinkRecord[],
  orderId: string,
) {
  const order = await tx.orders.getOrder(orderId);
  if (!order) throw new OrderError("ORDER_NOT_FOUND", "That service order does not exist.", 404);
  if (!links.some((link) => link.contactId === order.contactId)) {
    throw new OrderError("ORDER_NOT_FOUND", "That service order does not exist.", 404);
  }
  const contact = await tx.crm.getContact(order.contactId);
  if (!contact || contact.state === "merged" || contact.mergedIntoId !== null) {
    throw new OrderError("ORDER_NOT_FOUND", "That service order does not exist.", 404);
  }
  const milestones = await tx.orders.listMilestones(order.id);
  const facts = await tx.orders.listProgressFacts(order.id);
  return buildPortalOrderProjection(order, milestones, facts);
}
