import { Clipboard } from '@angular/cdk/clipboard';
import { Location } from '@angular/common';
import { Component, OnInit } from '@angular/core';
import { MatLegacySnackBar as MatSnackBar } from '@angular/material/legacy-snack-bar';
import { ActivatedRoute } from '@angular/router';
import { PlayerType } from '../../../../../server/src/api/player_type';
import { AppRoutingNavigationService } from '../../app-routing-navigation.service';

@Component({
    selector: 'app-page-join',
    templateUrl: './page-join.component.html',
    styleUrls: ['./page-join.component.scss']
})
export class PageJoinComponent implements OnInit {
    constructor(
        private navigation: AppRoutingNavigationService,
        private activatedRoute: ActivatedRoute,
        private snackBar: MatSnackBar,
        private location: Location,
        private clipboard: Clipboard) { }

    roomId = '';

    ngOnInit(): void {
        this.activatedRoute.paramMap.subscribe(value => {
            this.roomId = value.get('roomId');
        });
    }

    async onCopyLinkClick(event: MouseEvent) {
        event.preventDefault();
        await this.clipboard.copy(this.navigation.getJoinLink(this.roomId));
        this.snackBar.open('Ссылка скопирована в буфер обмена.', 'Огонь!', {
            horizontalPosition: 'center',
            duration: 3000
        });
    }

    async onJoinAsCaptainClick() {
        await this.navigation.toRoomBoard(this.roomId, PlayerType.Spymaster);
    }

    async onJoinAsTeammateClick() {
        await this.navigation.toRoomBoard(this.roomId, PlayerType.Regular);
    }

    async onBackClick() {
        this.location.back();
    }
}