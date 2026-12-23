// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { parseWorkoutFile } from './workoutFile'

describe('Garmin activity file', () => {
  it('reads running laps and ignores extraneous and location data', () => {
    const file = `<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Activities>
      <Activity Sport="Running"><Id>2026-12-07T10:30:00Z</Id>
        <Lap><TotalTimeSeconds>900</TotalTimeSeconds><DistanceMeters>2500</DistanceMeters>
          <Track><Trackpoint><Position><LatitudeDegrees>33</LatitudeDegrees></Position></Trackpoint></Track></Lap>
        <Lap><TotalTimeSeconds>600</TotalTimeSeconds><DistanceMeters>1300</DistanceMeters></Lap>
      </Activity>
      <Activity Sport="Biking"><Id>2026-12-07T12:30:00Z</Id><Lap><TotalTimeSeconds>100</TotalTimeSeconds></Lap></Activity>
    </Activities></TrainingCenterDatabase>`
    expect(parseWorkoutFile(file)).toEqual([{ start: Date.parse('2026-12-07T10:30:00Z'), minutes: 25, kilometers: 3.8 }])
  })

  it('rejects wrong XML and declarations that are unnecessary for TCX', () => {
    expect(() => parseWorkoutFile('<garbage/>')).toThrow('invalid-file')
    expect(() => parseWorkoutFile('<!DOCTYPE foo><TrainingCenterDatabase/>')).toThrow('invalid-file')
  })
})
