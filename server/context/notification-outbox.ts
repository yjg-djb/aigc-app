export interface NotificationOutboxDispatchResult {
  readonly claimed:number;
  readonly delivered:number;
  readonly deduplicated:number;
  readonly suppressed:number;
  readonly deadLettered:number;
}

export interface NotificationOutboxDispatcher {
  dispatchOutbox(limit:number,workerId?:string):Promise<NotificationOutboxDispatchResult>;
}
