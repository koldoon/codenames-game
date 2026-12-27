import { Location } from '@angular/common';
import { Component } from '@angular/core';

@Component({
    selector: 'app-page-rules',
    templateUrl: './page-rules.component.html',
    styleUrls: ['./page-rules.component.scss'],
    standalone: false
})
export class PageRulesComponent {

    constructor(
        private location: Location) {
    }

    onBackClick() {
        this.location.back();
    }
}
