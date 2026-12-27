import { Clipboard } from '@angular/cdk/clipboard';
import { Location } from '@angular/common';
import {
    Component,
    OnInit,
    inject,
    ChangeDetectionStrategy,
} from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute } from '@angular/router';
import { PlayerType } from '../../../../../server/src/api/player_type';
import { AppRoutingNavigationService } from '../../app-routing-navigation.service';

@Component({
    selector: 'app-page-join',
    templateUrl: './page-join.component.html',
    styleUrls: ['./page-join.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false,
})
export class PageJoinComponent implements OnInit {
    private navigation = inject(AppRoutingNavigationService);
    private activatedRoute = inject(ActivatedRoute);
    private snackBar = inject(MatSnackBar);
    private location = inject(Location);
    private clipboard = inject(Clipboard);

    roomId = '';

    ngOnInit(): void {
        this.activatedRoute.paramMap.subscribe((value) => {
            this.roomId = value.get('roomId');
        });
    }

    async onCopyLinkClick(event: MouseEvent) {
        event.preventDefault();
        await this.clipboard.copy(this.navigation.getJoinLink(this.roomId));
        this.snackBar.open('Ссылка скопирована в буфер обмена.', 'Огонь!', {
            horizontalPosition: 'center',
            duration: 3000,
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
