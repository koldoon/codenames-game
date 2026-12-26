import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { PageBoardComponent } from './components/page-board/page-board.component';
import { PageErrorComponent } from './components/page-error/page-error.component';
import { PageJoinComponent } from './components/page-join/page-join.component';
import { PageNewGameComponent } from './components/page-new-game/page-new-game.component';
import { PageRulesComponent } from './components/page-rules/page-rules.component';
import { PageStartComponent } from './components/page-start/page-start.component';
import { DictionariesResolve } from './services/dictionaries.resolve';

const routes: Routes = [
    { path: '', redirectTo: 'start', pathMatch: 'full' },
    { path: 'start', component: PageStartComponent },
    { path: 'rules', component: PageRulesComponent },
    {
        path: 'room/new',
        component: PageNewGameComponent,
        resolve: {
            dictionaries: DictionariesResolve
        }
    },
    { path: 'room/:roomId', redirectTo: 'room/:roomId/join', pathMatch: 'full' },
    { path: 'room/:roomId/join', component: PageJoinComponent },
    { path: 'room/:roomId/player/:playerType/board', component: PageBoardComponent },

    // Old "games chain" links are obsolete: the architecture was replaced
    // with rooms (see docs/technical/16-rooms-and-socketio.md, decision #1).
    // Explicit shapes instead of a "game/**" wildcard: Angular 9 does not
    // match wildcard segments inside a prefixed path.
    { path: 'game', redirectTo: 'error/404', pathMatch: 'full' },
    { path: 'game/:gameId', redirectTo: 'error/404', pathMatch: 'full' },
    { path: 'game/:gameId/join', redirectTo: 'error/404', pathMatch: 'full' },
    { path: 'game/:gameId/player/:playerType/board', redirectTo: 'error/404', pathMatch: 'full' },

    { path: 'error/:code', component: PageErrorComponent },
    { path: '**', redirectTo: 'start' }
];

@NgModule({
    imports: [
        RouterModule.forRoot(routes, { enableTracing: false })
    ],
    exports: [
        RouterModule
    ]
})
export class AppRoutingModule {
}