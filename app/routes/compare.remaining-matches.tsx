import { Header } from '@/components/custom/header'
import { MatchweekNumber, RescheduleInfo } from '@/components/custom/match'
import { Button } from '@/components/ui/button'
import { HybridTooltip, HybridTooltipContent, HybridTooltipTrigger } from '@/components/ui/hybrid-tooltip'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { CURRENT_SEASON, TEAMS_PER_SEASON } from '@/constants'
import { useIsMobile } from '@/hooks/use-mobile'
import type { FullMatchInfo, MatchInfo, SeasonTableData, Team } from '@/types'
import { formatFdr, getDifficultyRating, getFdrColorClass, getTeamPoints } from '@/utils/difficulty-rating'
import { formatSeason, getAnchorKeyFromMatch, getAnchorKeyFromString, getEssentialMatchInfo, isMatchFinished } from '@/utils/match'
import { fetchSeasonTable, fetchSeasons } from '@/utils/seasons-fetcher'
import { getEquivalentTeamFromAnotherSeason } from '@/utils/team-replacement'
import clsx from 'clsx'
import { Info, X } from 'lucide-react'
import { useState } from 'react'
import { useLoaderData, useSearchParams } from 'react-router'
import type { Route } from './+types/compare.remaining-matches'

// { "2024": { "Arsenal vs Tottenham": FullMatchInfo } }.
type MatchAnchorRecord = Record<string, Record<string, FullMatchInfo>>

interface MatchesAcrossSeasons {
  // { "16": { "Arsenal": FullMatchInfo | null } }
  matchesByGameweekByTeamRecord: Record<string, Record<string, FullMatchInfo | null>>
  comparison: MatchAnchorRecord
  currentSeasonTable: SeasonTableData[]
}

interface TableData {
  key: string
  gameweek: string
  isRescheduled: boolean
  teamMatchRecord: Record<
    string,
    {
      opponent: Team
      venue: string
      pastTwoSeasonsMatchInfo: [FullMatchInfo | undefined, FullMatchInfo | undefined]
      difficultyRating: number
    } | null
  >
}

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const params = new URL(request.url).searchParams
  const teamsString = params.getAll('teams') ?? []
  const teamsArray = teamsString.filter((team) => TEAMS_PER_SEASON[CURRENT_SEASON].includes(team))

  const matchesResponses = await fetchSeasons()
  const currentSeasonTable = await fetchSeasonTable(CURRENT_SEASON)
  const matchesAcrossSeasons = getMatchesAcrossSeasons(teamsArray, matchesResponses, currentSeasonTable)

  return { teams: teamsArray, matchesAcrossSeasons }
}

export default function RemainingMatches() {
  const { teams, matchesAcrossSeasons } = useLoaderData<typeof clientLoader>()
  const [, setSearchParams] = useSearchParams()
  const [selectedTeam, setSelectedTeam] = useState('Arsenal')

  return (
    <>
      <title>Compare Remaining Matches | Premier League Form Comparison</title>

      <Header
        heading="Remaining Matches"
        description={
          <>
            Compare the remaining matches of the current Premier League teams and show the equivalent fixture's results for the past 2
            seasons. Teams with higher points have a higher FDR, while away matches have a slightly higher FDR.
          </>
        }
      />

      <div className="flex flex-col gap-y-4">
        <div className="flex gap-2 flex-col md:flex-row">
          <Select
            value={selectedTeam}
            onValueChange={(value) => {
              setSelectedTeam(value)
            }}
          >
            <SelectTrigger className="w-full md:w-[50%]" data-ga-label="ga-select-team-button">
              <SelectValue placeholder="Team" />
            </SelectTrigger>
            <SelectContent>
              {TEAMS_PER_SEASON[CURRENT_SEASON].map((item) => (
                <SelectItem key={item} value={item}>
                  {item}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Button
            data-ga-label="ga-add-team-button"
            onClick={() => {
              if (teams.includes(selectedTeam)) {
                // TODO: add alert.
                return
              }

              setSearchParams((prev) => {
                const newSearchParams = new URLSearchParams(prev)
                newSearchParams.append('teams', selectedTeam)
                return newSearchParams
              })
            }}
          >
            Add to table
          </Button>
        </div>

        <div>
          {teams.length === 0 ? (
            <div className="italic text-center">Select 1 or more teams to compare the remaining fixtures.</div>
          ) : Object.keys(matchesAcrossSeasons.matchesByGameweekByTeamRecord).length === 0 ? (
            <div className="italic text-center">
              There are no remaining fixtures in Premier League season {formatSeason(CURRENT_SEASON, 'long')}.
            </div>
          ) : (
            <RemainingMatchesTable teams={teams} matchesAcrossSeasons={matchesAcrossSeasons} />
          )}
        </div>
      </div>
    </>
  )
}

function RemainingMatchesTable({ teams, matchesAcrossSeasons }: { matchesAcrossSeasons: MatchesAcrossSeasons; teams: string[] }) {
  const [, setSearchParams] = useSearchParams()
  const isMobile = useIsMobile()
  // Each array element represents a gameweek, in each item is a record for each team's match.
  const data: Record<string, TableData> = {}
  const gameWeeks = Object.keys(matchesAcrossSeasons.matchesByGameweekByTeamRecord).sort((a, b) => Number(a) - Number(b))

  // Track FDR values for averaging (home and away separately)
  const fdrTracker: Record<string, { home: number[]; away: number[] }> = {}
  teams.forEach((team) => {
    fdrTracker[team] = { home: [], away: [] }
  })

  const previousSeason = String(Number(CURRENT_SEASON) - 1)
  const twoSeasonsAgo = String(Number(CURRENT_SEASON) - 2)

  // Gate once per team: a team that didn't play in a past season has no comparable
  // fixture there, so its score tag for that season renders as "-".
  const teamPlayedInSeason: Record<string, { last: boolean; twoAgo: boolean }> = {}
  for (const team of teams) {
    teamPlayedInSeason[team] = {
      last: TEAMS_PER_SEASON[previousSeason]?.includes(team) ?? false,
      twoAgo: TEAMS_PER_SEASON[twoSeasonsAgo]?.includes(team) ?? false,
    }
  }

  for (const gameweek of gameWeeks) {
    const matchesByTeamRecord = matchesAcrossSeasons.matchesByGameweekByTeamRecord[gameweek]
    const teams = Object.keys(matchesByTeamRecord)

    let existingData = data[gameweek]
    if (!existingData) {
      const [gameweekNumber, rescheduleInfo] = gameweek.split('-')

      existingData = {
        key: gameweek,
        gameweek: gameweekNumber,
        isRescheduled: !!rescheduleInfo,
        teamMatchRecord: {},
      }
      data[gameweek] = existingData
    }

    for (const team of teams) {
      const teamMatch = matchesByTeamRecord[team]
      if (teamMatch === null) {
        existingData.teamMatchRecord[team] = null
        continue
      }

      const teamInPreviousSeason = getEquivalentTeamFromAnotherSeason(
        teamMatch.opponent.name,
        Number(CURRENT_SEASON),
        Number(CURRENT_SEASON) - 1,
      )
      const teamInTwoSeasonsAgo = getEquivalentTeamFromAnotherSeason(
        teamMatch.opponent.name,
        Number(CURRENT_SEASON),
        Number(CURRENT_SEASON) - 2,
      )

      // Calculate FDR based on opponent's points as percentile within league
      const leaderPoints = matchesAcrossSeasons.currentSeasonTable[0]?.points ?? 0
      const lastPlacePoints = matchesAcrossSeasons.currentSeasonTable[matchesAcrossSeasons.currentSeasonTable.length - 1]?.points ?? 0
      const opponentPoints = getTeamPoints(teamMatch.opponent.name, matchesAcrossSeasons.currentSeasonTable)
      const difficultyRating =
        opponentPoints !== undefined
          ? getDifficultyRating(opponentPoints, leaderPoints, lastPlacePoints, teamMatch.venue as 'home' | 'away')
          : 3 // Default to mid-tier if not found

      // Track FDR by venue for averaging
      if (teamMatch.venue === 'home') {
        fdrTracker[team].home.push(difficultyRating)
      } else {
        fdrTracker[team].away.push(difficultyRating)
      }

      const { last: showLast, twoAgo: showTwoAgo } = teamPlayedInSeason[team]

      existingData.teamMatchRecord[team] = {
        opponent: teamMatch.opponent,
        venue: teamMatch.venue,
        pastTwoSeasonsMatchInfo: [
          showLast
            ? getMatchFromOtherSeason(
                matchesAcrossSeasons.comparison[previousSeason],
                Number(CURRENT_SEASON),
                Number(CURRENT_SEASON) - 1,
                teamInPreviousSeason,
                team,
                teamMatch.venue,
              )
            : undefined,
          showTwoAgo
            ? getMatchFromOtherSeason(
                matchesAcrossSeasons.comparison[twoSeasonsAgo],
                Number(CURRENT_SEASON),
                Number(CURRENT_SEASON) - 2,
                teamInTwoSeasonsAgo,
                team,
                teamMatch.venue,
              )
            : undefined,
        ],
        difficultyRating,
      }
    }
  }

  // Calculate averages
  const averageFdr = Object.fromEntries(
    teams.map((team) => [
      team,
      {
        home: fdrTracker[team].home.length > 0 ? fdrTracker[team].home.reduce((a, b) => a + b, 0) / fdrTracker[team].home.length : 0,
        away: fdrTracker[team].away.length > 0 ? fdrTracker[team].away.reduce((a, b) => a + b, 0) / fdrTracker[team].away.length : 0,
      },
    ]),
  )

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="bg-red-500! w-fit!">GW</TableHead>
          {teams.map((team) => (
            <TableHead key={team} className="text-center">
              <div className="flex gap-x-2 justify-center items-center">
                <div>{team}</div>

                <Button
                  variant="outline"
                  size="icon-sm"
                  className="rounded-full w-5 h-5"
                  onClick={() => {
                    setSearchParams((prev) => {
                      const newSearchParams = new URLSearchParams(prev)
                      const teamsParam = newSearchParams.getAll('teams') ?? []
                      teamsParam.splice(teamsParam.indexOf(team), 1)
                      newSearchParams.delete('teams')

                      for (const team of teamsParam) {
                        newSearchParams.append('teams', team)
                      }

                      return newSearchParams
                    })
                  }}
                >
                  <X className="w-3! h-3!" aria-label="Remove column" />
                </Button>
              </div>
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {gameWeeks.map((gameweek) => {
          const row = data[gameweek]

          return (
            <TableRow key={`${row.gameweek}-${row.isRescheduled}`}>
              <TableCell className="bg-red-500! w-fit!">
                <MatchweekNumber gameweek={row.gameweek} isRescheduled={row.isRescheduled} />
              </TableCell>

              {teams.map((team, idx) => {
                const teamMatchInfo = row.teamMatchRecord[team]
                if (!teamMatchInfo) {
                  return (
                    <TableCell key={idx} className="text-center">
                      -
                    </TableCell>
                  )
                }

                const [lastSeasonMatch, twoSeasonsAgoMatch] = teamMatchInfo.pastTwoSeasonsMatchInfo

                return (
                  <TableCell key={idx} className="text-center">
                    <div className="flex flex-col gap-1">
                      <div className="flex gap-x-2 justify-center items-center">
                        <div>
                          {isMobile ? teamMatchInfo.opponent.shortName : teamMatchInfo.opponent.name}{' '}
                          <span className="font-bold">({teamMatchInfo.venue === 'home' ? 'H' : 'A'})</span>
                        </div>
                        <div className={clsx('px-2 py-1 rounded text-xs font-semibold', getFdrColorClass(teamMatchInfo.difficultyRating))}>
                          FDR {formatFdr(teamMatchInfo.difficultyRating)}
                        </div>
                      </div>
                      <div className="flex justify-center items-center">
                        <ul className="flex gap-x-2">
                          <li data-season={Number(CURRENT_SEASON) - 1}>
                            <ScoreTag
                              match={lastSeasonMatch}
                              currentSeasonOpponent={teamMatchInfo.opponent.name}
                              currentColumnTeam={team}
                            />
                          </li>
                          <li data-season={Number(CURRENT_SEASON) - 2}>
                            <ScoreTag
                              match={twoSeasonsAgoMatch}
                              currentSeasonOpponent={teamMatchInfo.opponent.name}
                              currentColumnTeam={team}
                            />
                          </li>
                        </ul>
                      </div>
                    </div>
                  </TableCell>
                )
              })}
            </TableRow>
          )
        })}
        <TableRow className="font-semibold bg-muted">
          <TableCell className="text-xs">Avg FDR</TableCell>
          {teams.map((team, idx) => (
            <TableCell key={idx}>
              <div className="flex flex-row justify-center items-center gap-1 text-xs">
                <div>
                  <span className="text-green-700">H:</span> {formatFdr(averageFdr[team].home)}
                </div>
                <div className="w-px h-4 border border-slate-300" />
                <div>
                  <span className="text-red-700">A:</span> {formatFdr(averageFdr[team].away)}
                </div>
              </div>
            </TableCell>
          ))}
        </TableRow>
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableCell colSpan={isMobile ? 4 : 5} className="italic">
            <RescheduleInfo />
          </TableCell>
        </TableRow>
      </TableFooter>
    </Table>
  )
}

function ScoreTag({
  match,
  currentSeasonOpponent,
  currentColumnTeam,
}: {
  match?: FullMatchInfo
  currentSeasonOpponent: string
  currentColumnTeam: string
}) {
  if (!match) {
    return <div className="p-1 py-0.5 rounded text-sm flex items-center justify-center gap-x-1 font-mono text-gray-400">–</div>
  }

  return (
    <div className={clsx(match.color, 'p-1 py-0.5 rounded text-sm flex items-center justify-center gap-x-1 font-mono')}>
      <div>
        {match.homeTeam.score}-{match.awayTeam.score}
      </div>
      {currentSeasonOpponent !== match.opponent.name && currentColumnTeam !== match.opponent.name ? (
        <HybridTooltip>
          <HybridTooltipTrigger asChild>
            <Info className="inline-block w-4 h-4" aria-label={`(equivalent team: ${match.opponent})`} />
          </HybridTooltipTrigger>
          <HybridTooltipContent>{match.opponent.name}</HybridTooltipContent>
        </HybridTooltip>
      ) : null}
    </div>
  )
}

function fillRemainingMatchAnchorRecord(record: MatchAnchorRecord, seasonMatches: MatchInfo[], team: string, year: string) {
  let seasonRecord = record[year]
  if (!seasonRecord) {
    record[year] = {}
    seasonRecord = record[year]
  }

  for (const match of seasonMatches) {
    const anchorKey = getAnchorKeyFromMatch(match, team)
    seasonRecord[anchorKey] = {
      ...match,
      ...getEssentialMatchInfo(match, team, { scoreColor: 'border' }),
    }
  }
}

function getMatchFromOtherSeason(
  record: Record<string, FullMatchInfo>,
  year: number,
  targetYear: number,
  opponent: string,
  team: string,
  venue: string,
) {
  let teamInTarget: string
  let opponentInTarget: string
  try {
    // Map both the column team and the opponent into the target season (a promoted team resolves to the
    // relegated team that occupied its slot).
    teamInTarget = getEquivalentTeamFromAnotherSeason(team, year, targetYear)
    opponentInTarget = getEquivalentTeamFromAnotherSeason(opponent, year, targetYear)
  } catch {
    // No equivalent team in the target season (e.g. a relegated opponent with no promotion slot).
    // Treat as "no comparable past fixture" rather than crashing the whole table.
    return undefined
  }

  // The reverse fixture may have the opposite home/away orientation in the past season,
  // so look up both orderings and use whichever exists. The two legs between the same
  // teams can appear, so prefer the leg matching the current season's venue instead of
  // just returning whichever comes first.
  const anchorKeys = [
    getAnchorKeyFromString(teamInTarget, opponentInTarget, team),
    getAnchorKeyFromString(opponentInTarget, teamInTarget, team),
  ]

  return (
    anchorKeys.map((key) => record[key]).find((match) => match !== undefined && match.venue === venue) ??
    anchorKeys.map((key) => record[key]).find((match) => match !== undefined)
  )
}

function getMatchesAcrossSeasons(
  teams: string[],
  matchesResponses: Record<string, MatchInfo[]>,
  currentSeasonTable: SeasonTableData[],
): MatchesAcrossSeasons {
  const matchesByGameweekByTeamRecord: MatchesAcrossSeasons['matchesByGameweekByTeamRecord'] = {}
  const comparison: MatchAnchorRecord = {}

  for (const match of matchesResponses[CURRENT_SEASON]) {
    const { homeTeam, awayTeam, matchWeek } = match

    if (!teams.includes(homeTeam.name) && !teams.includes(awayTeam.name)) continue
    if (!matchesByGameweekByTeamRecord[matchWeek]) {
      matchesByGameweekByTeamRecord[matchWeek] = {}
    }

    const iteratedTeams = [homeTeam.name, awayTeam.name].filter((team) => teams.includes(team))
    for (const team of iteratedTeams) {
      if (isMatchFinished(match)) {
        matchesByGameweekByTeamRecord[matchWeek][team] = null
        continue
      }

      let key: string = `${matchWeek}`
      if (matchesByGameweekByTeamRecord[matchWeek][team]) {
        key = `${matchWeek}-rescheduled`
        matchesByGameweekByTeamRecord[key] = matchesByGameweekByTeamRecord[key] ?? {}
      }

      matchesByGameweekByTeamRecord[key][team] = {
        ...match,
        ...getEssentialMatchInfo(match, team),
      }
    }

    if (matchesByGameweekByTeamRecord[matchWeek]) {
      const isAllNull = Object.values(matchesByGameweekByTeamRecord[matchWeek]).every((match) => match === null)
      if (isAllNull) {
        delete matchesByGameweekByTeamRecord[matchWeek]
      }
    }
  }

  for (const team of teams) {
    const previousYears = Object.keys(matchesResponses).filter((year) => year !== CURRENT_SEASON)
    for (const previousYear of previousYears) {
      // A team promoted after `previousYear` wasn't in that season; key its comparison record under the
      // team itself, but populate it from the relegated team that occupied its slot (its "relegation index").
      const equivalentTeam = getEquivalentTeamFromAnotherSeason(team, Number(CURRENT_SEASON), Number(previousYear))
      const seasonMatches = matchesResponses[previousYear].filter(
        (match) => match.homeTeam.name === equivalentTeam || match.awayTeam.name === equivalentTeam,
      )
      fillRemainingMatchAnchorRecord(comparison, seasonMatches, team, previousYear)
    }
  }

  return {
    matchesByGameweekByTeamRecord,
    comparison,
    currentSeasonTable,
  }
}
