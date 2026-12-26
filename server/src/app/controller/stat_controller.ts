import { Application, Router } from 'express';
import * as ms from 'pretty-ms';
import { bindClass } from '../../core/bind_class';
import { asyncJson } from '../../core/express/async_json';
import { OnApplicationInit } from '../../core/on_application_init';
import { RoomsGateway } from '../service/rooms_gateway';
import { RoomsService } from '../service/rooms_service';

export class StatController implements OnApplicationInit {
    constructor(
        private app: Application,
        private roomsGateway: RoomsGateway,
        private roomsService: RoomsService,
        private version: string) {
        bindClass(this);
    }

    private startedAt = Date.now();

    init() {
        this.app.use('/api/stat', Router()
            .get('/info', asyncJson(this.getServerStatistics))
        );
    }


    private async getServerStatistics() {
        return {
            clientsConnected: this.roomsGateway.clientsCount,
            totalGamesPlayed: this.roomsService.totalGamesPlayed,
            upTime: ms(Date.now() - this.startedAt),
            version: this.version
        }
    }
}