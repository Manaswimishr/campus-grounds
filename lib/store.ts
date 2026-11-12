// Manager instances for the three subsystems.
// The database is the single source of truth:
// methods rebuild priority queues and load seat occupancy directly from the DB on each request,
// making them fully serverless-safe.

import { OrderQueueManager } from "./orderQueue";
import { SeatingManager } from "./seating";
import { DeliveryManager } from "./delivery";

export { OrderQueueManager, SeatingManager, DeliveryManager };

export const orderQueue = new OrderQueueManager();
export const seating = new SeatingManager();
export const delivery = new DeliveryManager();
