import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { PlayerType } from '../../../server/src/api/player_type';

/**
 * To simplify refactoring and reusing different application
 * navigation routes, all the routes formatting in one place.
 */
@Injectable()
export class AppRoutingNavigationService {
    private router = inject(Router);

    toStart() {
        this.router.navigate(['start']);
    }

    toNewRoom() {
        this.router.navigate(['room/new']);
    }

    toRules() {
        this.router.navigate(['rules']);
    }

    toRoomJoin(roomId: string) {
        this.router.navigate(['room', roomId, 'join']);
    }

    toRoomBoard(roomId: string, playerType: PlayerType) {
        this.router.navigate(['room', roomId, 'player', playerType, 'board']);
    }

    toError(code: number) {
        this.router.navigate(['error', code]);
    }


    getJoinLink(roomId: string) {
        return `${window.location.origin}/room/${roomId}/join`;
    }
}