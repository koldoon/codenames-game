import * as compression from 'compression';
import * as express from 'express';
import * as fs from 'fs';
import * as helmet from 'helmet';
import * as http from 'http';
import * as path from 'path';
import { config } from '../config';
import { ExpressRequestContext } from '../core/express/context/express_request_context';
import { RequestContextData } from '../core/express/context/request_context_data';
import { request_id_middleware } from '../core/express/context/request_id_middleware';
import { Logecom } from '../core/logecom/logecom';
import { expressLogMiddleware } from '../core/logecom/translators/http_formatter';
import { OnApplicationInit } from '../core/on_application_init';
import { appRoot } from '../root';
import { DictionariesController } from './controller/dictionaries_controller';
import { ErrorsController } from './controller/errors_controller';
import { FrontendController } from './controller/frontend_controller';
import { NotFoundController } from './controller/not_found_controller';
import { StatController } from './controller/stat_controller';
import { DictionariesService } from './service/dictionaries_service';
import { InMemoryRoomStore } from './service/room_store';
import { RoomsGateway } from './service/rooms_gateway';
import { RoomsService } from './service/rooms_service';
import expressRequestIdMiddleware = request_id_middleware.expressRequestIdMiddleware;

export class Application {
    private readonly logger = Logecom.createLogger(this.constructor.name);
    private readonly version = fs.readFileSync(path.join(appRoot, 'version')).toString().trim();

    constructor(private port: number | string) {
        process.on('unhandledRejection', reason => this.logger.error('Unhandled Rejection', reason));
        process.on('uncaughtException', error => this.logger.error('Uncaught Exception', error));

        this.bootstrap().then(() => {
            this.logger.info('Application started' + (config.nodeEnv == 'production' ? ' in PRODUCTION mode' : ''));
            this.logger.info(`Listening on port: ${port}`);
        });
    }

    private async bootstrap() {
        this.logger.warn('Starting codenames-game server');
        this.logger.info(`Git commit [${this.version}]`);

        // Build application context respecting dependencies
        const app = express();

        // Socket.io attaches to the plain http server (websocket + polling)
        const httpServer = http.createServer(app);

        const requestContext = new ExpressRequestContext<RequestContextData>();
        const dictionariesService = new DictionariesService();
        const roomStore = new InMemoryRoomStore(path.join(appRoot, '../data/rooms.json'));
        const roomsService = new RoomsService(dictionariesService, roomStore);
        const roomsGateway = new RoomsGateway(httpServer, roomsService);
        const dictionariesController = new DictionariesController(app, dictionariesService);
        const statController = new StatController(app, roomsGateway, roomsService, this.version);
        const frontendController = new FrontendController(app);
        const notFoundController = new NotFoundController(app);
        const errorsController = new ErrorsController(app);

        // Init services and middleware
        app
            .use(helmet())
            .use(compression())
            .use(requestContext.expressMiddleware())
            .use(expressRequestIdMiddleware(requestContext))
            .use(expressLogMiddleware(req => requestContext.get(req).uid));

        await this.initModules(
            dictionariesService,
            roomsService,
            roomsGateway,
            dictionariesController,
            statController,
            notFoundController,
            frontendController,
            errorsController
        );

        await new Promise<void>(resolve => httpServer.listen(Number(this.port), '0.0.0.0', resolve));
    }

    private async initModules(...args: OnApplicationInit[]) {
        for (const module of args) {
            this.logger.debug('Starting module:', module.constructor.name);
            await module.init();
        }
    }
}