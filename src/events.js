// Every new or changed ticket and message goes through here: save, then broadcast.
// Push notifications (Phase 4) and the AI service (later) plug in at this point.
export function createPublisher(data, hub, push) {
  return function publish(table, type, change) {
    const { result, event } = data.transaction(() => {
      const result = change();
      const event = result.changed
        ? data.addEvent(table.restaurantId, table, type, result.value)
        : null;
      return { result, event };
    });
    if (event) {
      hub.broadcast(table, event);
      push.notify(table.restaurantId, event);
    }
    return result.value;
  };
}
