import { Clipboard } from '@angular/cdk/clipboard';
import { AfterViewInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute } from '@angular/router';
import { Subject } from 'rxjs';
import { filter, takeUntil } from 'rxjs/operators';
import { GameStatus } from '../../../../../server/src/api/game_status';
import { PlayerType } from '../../../../../server/src/api/player_type';
import { bindClass } from '../../../../../server/src/core/bind_class';
import { Agent } from '../../../../../server/src/model/agent';
import { AppRoutingNavigationService } from '../../app-routing-navigation.service';
import { RoomService } from '../../services/room.service';
import { HttpLoadingStatusService } from '../../services/http-loading-status.service';
import { NewGameConfirmPopupComponent } from './new-game-confirm-popup/new-game-confirm-popup.component';

@Component({
    selector: 'app-page-board',
    templateUrl: './page-board.component.html',
    styleUrls: ['./page-board.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: false
})
export class PageBoardComponent implements OnInit, OnDestroy, AfterViewInit {
    httpLoadingStatusService = inject(HttpLoadingStatusService);
    roomService = inject(RoomService);
    private navigation = inject(AppRoutingNavigationService);
    private activatedRoute = inject(ActivatedRoute);
    private cd = inject(ChangeDetectorRef);
    private snackBar = inject(MatSnackBar);
    private clipboard = inject(Clipboard);
    private dialog = inject(MatDialog);

    constructor() {
        bindClass(this);
    }

    @ViewChild('container')
    boardView: ElementRef<HTMLDivElement>;
    cardFontSize = 0;

    game = <GameStatus> {
        blueLeft: 0,
        redLeft: 0,
        gameInRoom: 0,
        log: [],
        move: {}
    };
    playersCount = 0;
    playerType = PlayerType.Regular;
    destroy$ = new Subject();

    /** Подсказка «поверни телефон» в портретной ориентации dismiss-ится юзером */
    rotateDismissed = false;

    /** Выдвижная панель «Вести из Центра» на узких экранах (кнопка в шапке) */
    logOpen = false;
    /** Непрочитанные сообщения для бейджа-индикатора на кнопке в шапке */
    unreadCount = 0;
    private knownLogLength = 0;

    toggleLog() {
        if (this.logOpen) {
            this.closeLog();
        } else {
            this.openLog();
        }
    }

    openLog() {
        this.logOpen = true;
        this.unreadCount = 0;
    }

    closeLog() {
        this.logOpen = false;
    }

    ngOnInit(): void {
        this.activatedRoute.paramMap
            .subscribe(value => {
                this.playerType = Number(value.get('playerType'));
                this.roomService.joinRoom(value.get('roomId'), this.playerType);
                this.cd.markForCheck();
            });

        this.roomService.game
            .pipe(
                takeUntil(this.destroy$),
                filter(value => value != null))
            .subscribe(value => {
                this.game = value;
                // Бейдж непрочитанного: растёт, пока панель закрыта;
                // при открытии обнуляется (см. openLog)
                const logLen = value.log ? value.log.length : 0;
                if (logLen > this.knownLogLength && !this.logOpen)
                    this.unreadCount += logLen - this.knownLogLength;
                this.knownLogLength = logLen;
                this.cd.markForCheck();
            });

        this.roomService.playersCount
            .pipe(takeUntil(this.destroy$))
            .subscribe(value => {
                this.playersCount = value;
                this.cd.markForCheck();
            })
    }

    ngOnDestroy(): void {
        this.snackBar.dismiss();
        this.destroy$.next();
    }

    agentId(index: number, agent: Agent) {
        return agent.name;
    }

    onCopyGameLinkClick() {
        this.clipboard.copy(this.navigation.getJoinLink(this.roomService.roomId));
        this.snackBar.open('Ссылка скопирована в буфер обмена', 'Огонь!', { duration: 2000 });
    }

    onUncoverClick(index: number) {
        this.roomService.uncoverAgent(index);
    }

    onNewGameClick() {
        if (this.roomService.game.value.isFinished) {
            this.startNewGameInRoom();
        }
        else {
            const dialogRef = this.dialog.open(NewGameConfirmPopupComponent, {});
            dialogRef.afterClosed().subscribe(value => {
                if (value === 1)
                    this.startNewGameInRoom();
            });
        }
    }

    /**
     * The next round starts inside the same room: the board is reset
     * in place via the "game:started" push — no navigation, the link
     * stays the same (rooms architecture, docs/technical/16).
     */
    startNewGameInRoom() {
        this.roomService.startNewGame();
    }

    ngAfterViewInit(): void {
        this.onBoardResized();
    }

    @HostListener('window:resize')
    onBoardResized() {
        if (!this.boardView || !this.boardView.nativeElement)
            return;

        // Размер слова подстраивается под ширину доски, но не опускается
        // ниже читаемого минимума и не разрастается на больших экранах
        const computed = (this.boardView.nativeElement.offsetWidth - 16 * 2 - 8 * 4) / 5 * 0.1;
        this.cardFontSize = Math.min(26, Math.max(10, computed));
        this.cd.detectChanges();
    }

    onHelpClick() {
        this.navigation.toRules();
    }
}
