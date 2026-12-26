import { IncomingMessage } from 'http';

export interface RequestContext<T extends object> {
    get(req: IncomingMessage): T;
}
