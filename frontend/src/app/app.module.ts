import { ClipboardModule } from '@angular/cdk/clipboard';
import { HTTP_INTERCEPTORS, HttpClientModule } from '@angular/common/http';
import { NgModule } from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { MatBadgeModule } from '@angular/material/badge';
import { MatLegacyButtonModule as MatButtonModule } from '@angular/material/legacy-button';
import { MatLegacyCardModule as MatCardModule } from '@angular/material/legacy-card';
import { MatLegacyCheckboxModule as MatCheckboxModule } from '@angular/material/legacy-checkbox';
import { MatLegacyChipsModule as MatChipsModule } from '@angular/material/legacy-chips';
import { MatRippleModule } from '@angular/material/core';
import { MatLegacyDialogModule as MatDialogModule } from '@angular/material/legacy-dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatLegacyFormFieldModule as MatFormFieldModule } from '@angular/material/legacy-form-field';
import { MatGridListModule } from '@angular/material/grid-list';
import { MatIconModule } from '@angular/material/icon';
import { MatLegacyInputModule as MatInputModule } from '@angular/material/legacy-input';
import { MatLegacyProgressBarModule as MatProgressBarModule } from '@angular/material/legacy-progress-bar';
import { MatLegacySnackBarModule as MatSnackBarModule } from '@angular/material/legacy-snack-bar';
import { MatToolbarModule } from '@angular/material/toolbar';
import { BrowserModule } from '@angular/platform-browser';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';

import { AppComponent } from './app.component';
import { AppRoutingModule } from './app-routing.module';
import { AppRoutingNavigationService } from './app-routing-navigation.service';
import { AgentCardComponent } from './components/page-board/agent-card/agent-card.component';
import { PageBoardComponent } from './components/page-board/page-board.component';
import { NewGameConfirmPopupComponent } from './components/page-board/new-game-confirm-popup/new-game-confirm-popup.component';
import { PageErrorComponent } from './components/page-error/page-error.component';
import { GameFlowPanelComponent } from './components/page-board/game-flow-panel/game-flow-panel.component';
import { PageJoinComponent } from './components/page-join/page-join.component';
import { PageStartComponent } from './components/page-start/page-start.component';
import { LogItemComponent } from './components/page-board/game-flow-panel/log-item/log-item.component';
import { PageNewGameComponent } from './components/page-new-game/page-new-game.component';
import { PageRulesComponent } from './components/page-rules/page-rules.component';
import { DictionariesResolve } from './services/dictionaries.resolve';
import { DictionariesService } from './services/dictionaries.service';
import { RoomService } from './services/room.service';
import { HttpLoadingStatusInterceptor } from './services/http-loading-status.interceptor';
import { HttpLoadingStatusService } from './services/http-loading-status.service';
import { SpymasterHintInputComponent } from './components/page-board/game-flow-panel/spymaster-form-field/spymaster-hint-input.component';

@NgModule({
    declarations: [
        AppComponent,
        PageStartComponent,
        PageBoardComponent,
        PageJoinComponent,
        AgentCardComponent,
        PageErrorComponent,
        NewGameConfirmPopupComponent,
        GameFlowPanelComponent,
        LogItemComponent,
        PageNewGameComponent,
        PageRulesComponent,
        SpymasterHintInputComponent
    ],
    imports: [
        BrowserModule,
        HttpClientModule,
        AppRoutingModule,
        BrowserAnimationsModule,
        ClipboardModule,
        MatButtonModule,
        MatDividerModule,
        MatSnackBarModule,
        MatGridListModule,
        MatToolbarModule,
        MatCheckboxModule,
        MatCardModule,
        MatProgressBarModule,
        MatRippleModule,
        MatIconModule,
        MatBadgeModule,
        MatChipsModule,
        MatDialogModule,
        MatFormFieldModule,
        MatInputModule,
        ReactiveFormsModule
    ],
    providers: [
        { provide: HTTP_INTERCEPTORS, multi: true, useClass: HttpLoadingStatusInterceptor },
        DictionariesResolve,
        DictionariesService,
        RoomService,
        HttpLoadingStatusService,
        AppRoutingNavigationService
    ],
    bootstrap: [AppComponent]
})
export class AppModule {}
