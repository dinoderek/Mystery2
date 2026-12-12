import {
	DEFAULT_PROFILE_DISPLAY,
	ProfileDisplaySchema,
	type ProfileDisplay,
	type ProfileDisplayUpdate,
} from '@my2/shared';
import { callApi, callApiGet, type ApiResult } from '$lib/api/client';
import { readAnswer } from './contract';

const ENDPOINT = 'profile-display';

export class ProfileDisplayStore {
	state = $state<ProfileDisplay>({ ...DEFAULT_PROFILE_DISPLAY });
	loading = $state(true);
	saving = $state(false);
	error = $state<string | null>(null);

	async load(): Promise<boolean> {
		this.loading = true;
		const loaded = this.apply(await callApiGet(ENDPOINT));
		this.loading = false;
		return loaded;
	}

	async save(update: ProfileDisplayUpdate): Promise<boolean> {
		this.saving = true;
		const saved = this.apply(await callApi(ENDPOINT, update));
		this.saving = false;
		return saved;
	}

	private apply(result: ApiResult): boolean {
		const answer = readAnswer(result, ProfileDisplaySchema, ENDPOINT);
		if (!answer.ok) {
			this.error = answer.message;
			return false;
		}
		this.state = answer.value;
		this.error = null;
		return true;
	}
}
