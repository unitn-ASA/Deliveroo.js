/**
 * RewardDecayingSystem provides parcel reward calculation and decay functions.
 * Minimal system - no tracking, no lifecycle methods.
 */
class RewardDecayingSystem {

    /**
     * Calculate initial reward for a new parcel.
     * @param {{ reward_avg: number, reward_variance: number }} parcelRules
     * @param {() => number} random - Random numbers in [0, 1)
     * @param {number} [overrideReward] - Optional override value
     * @returns {number}
     */
    calculateReward(parcelRules, random, overrideReward) {
        if (overrideReward !== undefined) {
            return overrideReward;
        }

        const variance = parcelRules.reward_variance;
        const avg = parcelRules.reward_avg;

        return Math.floor((random() * variance * 2) + (avg - variance));
    }

    /**
     * Decay reward for a parcel by 1.
     * @param {import('../core/Parcel.js').default} parcel
     * @returns {boolean} True if parcel expired (reward <= 0)
     */
    decayParcel(parcel) {
        if (parcel.expired) {
            return false;
        }

        parcel.reward = Math.floor(parcel.reward - 1);

        if (parcel.reward <= 0) {
            parcel.expired = true;
            return true;
        }

        return false;
    }
}

export default RewardDecayingSystem;
