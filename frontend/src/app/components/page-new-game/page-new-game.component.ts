import { Location } from '@angular/common';
import {
    Component,
    OnInit,
    inject,
    ChangeDetectionStrategy,
} from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';
import { DictionaryDescription } from '../../../../../server/src/api/dictionary_description';
import { AppRoutingNavigationService } from '../../app-routing-navigation.service';
import { DictionariesService } from '../../services/dictionaries.service';
import { RoomService } from '../../services/room.service';

@Component({
    selector: 'app-page-dictionaries',
    templateUrl: './page-new-game.component.html',
    styleUrls: ['./page-new-game.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false,
})
export class PageNewGameComponent implements OnInit {
    private dictionariesService = inject(DictionariesService);
    private snackBar = inject(MatSnackBar);
    private navigation = inject(AppRoutingNavigationService);
    private location = inject(Location);
    private roomService = inject(RoomService);

    dictionaries: DictionaryDescription[] = [];

    ngOnInit(): void {
        this.dictionaries = this.dictionariesService.dictionaries;
    }

    onDictionarySelect(index: number) {
        this.roomService
            .createRoom(index)
            .then((roomId) => this.navigation.toRoomJoin(roomId))
            .catch(() =>
                this.snackBar.open('Что-то пошло не так...', 'Тваю ж мать!', {
                    duration: 5000,
                })
            );
    }

    onBackClick() {
        this.location.back();
    }
}
