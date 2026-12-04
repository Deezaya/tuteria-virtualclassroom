type StreamTicket = { ticket: string };

export function connectTicketedEventSource(
  getTicket: () => Promise<StreamTicket>,
  getUrl: (ticket: string) => string,
  onConnect: (events: EventSource) => void,
): () => void {
  let closed = false;
  let source: EventSource | null = null;
  let retryTimer: number | null = null;

  const scheduleReconnect = () => {
    if (closed || retryTimer !== null) return;
    retryTimer = window.setTimeout(() => {
      retryTimer = null;
      void connect();
    }, 1000);
  };

  const connect = async () => {
    try {
      const { ticket } = await getTicket();
      if (closed) return;

      const next = new EventSource(getUrl(ticket), { withCredentials: true });
      source = next;
      onConnect(next);
      next.onerror = () => {
        if (closed || source !== next) return;
        next.close();
        source = null;
        scheduleReconnect();
      };
    } catch (error) {
      console.error("Could not open the event stream.", error);
      scheduleReconnect();
    }
  };

  void connect();

  return () => {
    closed = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    source?.close();
    source = null;
  };
}
