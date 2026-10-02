import { describe,expect,it } from "vitest";
import { isLocationRadiusDiscoveryEnabled } from "@/lib/rewards/discovery-config";
describe("location radius server gate",()=>{
  it("requires exact true plus GCP browser identity",()=>{
    expect(isLocationRadiusDiscoveryEnabled({})).toBe(false);
    for(const value of[undefined,"false","TRUE","1"," true "])expect(isLocationRadiusDiscoveryEnabled({REWARDS_LOCATION_RADIUS_DISCOVERY_ENABLED:value,ACCQUI_BROWSER_IDENTITY_MODE:"identity-platform"})).toBe(false);
    expect(isLocationRadiusDiscoveryEnabled({REWARDS_LOCATION_RADIUS_DISCOVERY_ENABLED:"true",ACCQUI_BROWSER_IDENTITY_MODE:"supabase"})).toBe(false);
    expect(isLocationRadiusDiscoveryEnabled({REWARDS_LOCATION_RADIUS_DISCOVERY_ENABLED:"true",ACCQUI_BROWSER_IDENTITY_MODE:"identity-platform"})).toBe(true);
  });
});
